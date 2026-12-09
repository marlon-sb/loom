import type { ParsedBackupResult } from '../domain/backup';
import { makeEntryId, todayKey } from '../domain/dates';
import { deriveEntryStatus } from '../domain/scoring';
import { createDemoDataset } from '../domain/seed';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type EntryStatus,
  type Habit,
  type HabitColorKey,
  type HabitEntry,
  type HabitFrequency,
  type HabitType,
  type TargetType,
  type TimeOfDay,
} from '../domain/types';
import { db, SETTINGS_DOC_KEY } from './database';

export interface HabitDraft {
  name: string;
  question?: string;
  type: HabitType;
  color: HabitColorKey;
  timeOfDay: TimeOfDay;
  frequency: HabitFrequency;
  targetValue?: number;
  targetType?: TargetType;
  unit?: string;
  quickStep?: number;
}

function generateHabitId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `h_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function createHabit(draft: HabitDraft): Promise<Habit> {
  const existing = await db.habits.toArray();
  const maxOrder = existing.reduce((acc, h) => Math.max(acc, h.sortOrder), -1);

  const habit: Habit = {
    id: generateHabitId(),
    name: draft.name.trim(),
    question: draft.question?.trim() || undefined,
    type: draft.type,
    color: draft.color,
    timeOfDay: draft.timeOfDay,
    frequency: draft.frequency,
    targetValue: draft.type === 'numeric' ? (draft.targetValue ?? 1) : undefined,
    targetType: draft.type === 'numeric' ? (draft.targetType ?? 'at_least') : undefined,
    unit: draft.type === 'numeric' ? draft.unit?.trim() || undefined : undefined,
    quickStep:
      draft.type === 'numeric' && draft.quickStep && draft.quickStep > 0
        ? draft.quickStep
        : undefined,
    sortOrder: maxOrder + 1,
    archived: false,
    createdAt: todayKey(),
  };

  await db.habits.add(habit);
  return habit;
}

export async function updateHabit(id: string, draft: HabitDraft): Promise<void> {
  await db.habits.update(id, {
    name: draft.name.trim(),
    question: draft.question?.trim() || undefined,
    type: draft.type,
    color: draft.color,
    timeOfDay: draft.timeOfDay,
    frequency: draft.frequency,
    targetValue: draft.type === 'numeric' ? (draft.targetValue ?? 1) : undefined,
    targetType: draft.type === 'numeric' ? (draft.targetType ?? 'at_least') : undefined,
    unit: draft.type === 'numeric' ? draft.unit?.trim() || undefined : undefined,
    quickStep:
      draft.type === 'numeric' && draft.quickStep && draft.quickStep > 0
        ? draft.quickStep
        : undefined,
  });
}

export async function setHabitArchived(id: string, archived: boolean): Promise<void> {
  await db.habits.update(id, { archived });
}

export async function deleteHabit(id: string): Promise<void> {
  await db.transaction('rw', db.habits, db.entries, async () => {
    await db.entries.where('habitId').equals(id).delete();
    await db.habits.delete(id);
  });
}

export async function moveHabitOrder(
  habitId: string,
  direction: 'up' | 'down',
  scopedHabitIds: string[],
): Promise<void> {
  const index = scopedHabitIds.indexOf(habitId);
  if (index === -1) return;
  const swapIndex = direction === 'up' ? index - 1 : index + 1;
  if (swapIndex < 0 || swapIndex >= scopedHabitIds.length) return;

  const targetId = scopedHabitIds[swapIndex];
  await db.transaction('rw', db.habits, async () => {
    const a = await db.habits.get(habitId);
    const b = await db.habits.get(targetId);
    if (!a || !b) return;
    if (a.sortOrder === b.sortOrder) {
      // Normalize orders within scope
      const reordered = [...scopedHabitIds];
      reordered[index] = targetId;
      reordered[swapIndex] = habitId;
      await Promise.all(
        reordered.map((id, idx) => db.habits.update(id, { sortOrder: idx })),
      );
    } else {
      await db.habits.update(a.id, { sortOrder: b.sortOrder });
      await db.habits.update(b.id, { sortOrder: a.sortOrder });
    }
  });
}

export async function toggleBooleanEntry(habit: Habit, date: string): Promise<'done' | 'cleared'> {
  const id = makeEntryId(habit.id, date);
  const existing = await db.entries.get(id);
  const note = existing?.note?.trim() || undefined;

  if (existing?.status === 'done') {
    if (note) {
      await db.entries.put({
        id,
        habitId: habit.id,
        date,
        status: 'none',
        note,
        updatedAt: new Date().toISOString(),
      });
    } else {
      await db.entries.delete(id);
    }
    return 'cleared';
  }

  await db.entries.put({
    id,
    habitId: habit.id,
    date,
    status: 'done',
    note,
    updatedAt: new Date().toISOString(),
  });
  return 'done';
}

export interface SaveEntryInput {
  status: EntryStatus;
  value?: number;
  note?: string;
}

export async function saveHabitEntry(
  habit: Habit,
  date: string,
  input: SaveEntryInput,
): Promise<void> {
  const id = makeEntryId(habit.id, date);
  const cleanNote = input.note?.trim() || undefined;

  let finalStatus: EntryStatus = input.status;
  let finalValue = input.value;

  if (habit.type === 'numeric' && finalStatus !== 'skipped' && finalStatus !== 'none') {
    const derived = deriveEntryStatus(habit, finalValue);
    if (!derived) {
      finalStatus = 'none';
      finalValue = undefined;
    } else {
      finalStatus = derived;
    }
  } else if (finalStatus === 'skipped' || finalStatus === 'none') {
    finalValue = undefined;
  }

  if (finalStatus === 'none' && !cleanNote) {
    await db.entries.delete(id);
    return;
  }

  const entry: HabitEntry = {
    id,
    habitId: habit.id,
    date,
    status: finalStatus,
    value: finalValue,
    note: cleanNote,
    updatedAt: new Date().toISOString(),
  };

  await db.entries.put(entry);
}

export async function updateAppSettings(patch: Partial<AppSettings>): Promise<void> {
  const existing = await db.settings.get(SETTINGS_DOC_KEY);
  const current = {
    ...DEFAULT_SETTINGS,
    ...((existing?.value as Partial<AppSettings> | undefined) ?? {}),
  };
  await db.settings.put({
    key: SETTINGS_DOC_KEY,
    value: { ...current, ...patch },
  });
}

export async function importBackupData(
  parsed: ParsedBackupResult,
  mode: 'merge' | 'replace',
): Promise<void> {
  await db.transaction('rw', db.habits, db.entries, db.settings, async () => {
    if (mode === 'replace') {
      await db.entries.clear();
      await db.habits.clear();
    }
    if (parsed.habits.length > 0) {
      await db.habits.bulkPut(parsed.habits);
    }
    if (parsed.entries.length > 0) {
      await db.entries.bulkPut(parsed.entries);
    }
    if (parsed.settings && mode === 'replace') {
      await db.settings.put({
        key: SETTINGS_DOC_KEY,
        value: { ...DEFAULT_SETTINGS, ...parsed.settings },
      });
    }
  });
}

export async function loadDemoData(): Promise<void> {
  const demo = createDemoDataset();
  await db.transaction('rw', db.habits, db.entries, async () => {
    await db.entries.clear();
    await db.habits.clear();
    await db.habits.bulkPut(demo.habits);
    await db.entries.bulkPut(demo.entries);
  });
}

export async function clearAllData(): Promise<void> {
  await db.transaction('rw', db.habits, db.entries, async () => {
    await db.entries.clear();
    await db.habits.clear();
  });
}
