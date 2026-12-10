import { HABIT_COLOR_KEYS } from './colors';
import { isValidDateKey, makeEntryId, todayKey } from './dates';
import { isValidTimeHHMM } from './reminders';
import type {
  AppSettings,
  BackupPayloadV1,
  EntryStatus,
  Habit,
  HabitColorKey,
  HabitEntry,
  HabitFrequency,
  HabitReminder,
  TimeOfDay,
} from './types';

export function buildBackupPayload(
  habits: Habit[],
  entries: HabitEntry[],
  settings: AppSettings,
): BackupPayloadV1 {
  return {
    schemaVersion: 1,
    app: 'loom',
    exportedAt: new Date().toISOString(),
    habits,
    entries,
    settings,
  };
}

export function serializeBackupJson(
  habits: Habit[],
  entries: HabitEntry[],
  settings: AppSettings,
): string {
  return JSON.stringify(buildBackupPayload(habits, entries, settings), null, 2);
}

const VALID_TIME_OF_DAY = new Set<TimeOfDay>([
  'morning',
  'afternoon',
  'evening',
  'anytime',
]);
const VALID_COLORS = new Set<HabitColorKey>(HABIT_COLOR_KEYS);
const VALID_STATUS = new Set<EntryStatus>(['done', 'skipped', 'partial', 'none']);

function isValidFrequency(freq: unknown): freq is HabitFrequency {
  if (!freq || typeof freq !== 'object') return false;
  const f = freq as Record<string, unknown>;
  switch (f.kind) {
    case 'daily':
      return true;
    case 'weekdays':
      return (
        Array.isArray(f.days) &&
        f.days.length > 0 &&
        f.days.every((d) => typeof d === 'number' && d >= 0 && d <= 6)
      );
    case 'times_per_week':
      return typeof f.count === 'number' && f.count >= 1 && f.count <= 7;
    case 'interval':
      return typeof f.everyDays === 'number' && f.everyDays >= 1 && f.everyDays <= 90;
    case 'times_per_month':
      return typeof f.count === 'number' && f.count >= 1 && f.count <= 31;
    default:
      return false;
  }
}

export interface ParsedBackupResult {
  habits: Habit[];
  entries: HabitEntry[];
  settings?: Partial<AppSettings>;
  exportedAt?: string;
}

export function parseBackupJson(rawText: string): ParsedBackupResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Arquivo JSON inválido. Verifique se o backup não foi corrompido.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Estrutura de backup inválida.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== 1 || !Array.isArray(obj.habits) || !Array.isArray(obj.entries)) {
    throw new Error('Formato de backup não reconhecido (esperado Loom schemaVersion 1).');
  }

  const fallbackDate = todayKey();
  const habits: Habit[] = [];
  const habitIds = new Set<string>();

  for (let i = 0; i < obj.habits.length; i++) {
    const h = obj.habits[i] as Record<string, unknown>;
    if (!h || typeof h !== 'object') continue;
    if (typeof h.id !== 'string' || !h.id.trim()) continue;
    if (typeof h.name !== 'string' || !h.name.trim()) continue;

    const type = h.type === 'numeric' ? 'numeric' : 'boolean';
    const color: HabitColorKey = VALID_COLORS.has(h.color as HabitColorKey)
      ? (h.color as HabitColorKey)
      : 'sage';
    const timeOfDay: TimeOfDay = VALID_TIME_OF_DAY.has(h.timeOfDay as TimeOfDay)
      ? (h.timeOfDay as TimeOfDay)
      : 'anytime';
    const frequency: HabitFrequency = isValidFrequency(h.frequency)
      ? h.frequency
      : { kind: 'daily' };
    const createdAt =
      typeof h.createdAt === 'string' && isValidDateKey(h.createdAt)
        ? h.createdAt
        : fallbackDate;

    let reminders: HabitReminder[] | undefined;
    if (Array.isArray(h.reminders)) {
      const validReminders: HabitReminder[] = [];
      for (let rIdx = 0; rIdx < h.reminders.length; rIdx++) {
        const rawRem = h.reminders[rIdx] as Record<string, unknown>;
        if (!rawRem || typeof rawRem !== 'object') continue;
        if (typeof rawRem.time !== 'string' || !isValidTimeHHMM(rawRem.time)) continue;
        validReminders.push({
          id:
            typeof rawRem.id === 'string' && rawRem.id.trim()
              ? rawRem.id.trim()
              : `rem_${i}_${rIdx}`,
          time: rawRem.time.trim(),
          message:
            typeof rawRem.message === 'string' && rawRem.message.trim()
              ? rawRem.message.trim()
              : undefined,
          enabled: rawRem.enabled !== false,
        });
      }
      if (validReminders.length > 0) reminders = validReminders;
    }

    const habit: Habit = {
      id: h.id,
      name: h.name.trim(),
      question: typeof h.question === 'string' && h.question.trim() ? h.question.trim() : undefined,
      type,
      color,
      timeOfDay,
      frequency,
      targetValue:
        type === 'numeric' && typeof h.targetValue === 'number' && !Number.isNaN(h.targetValue)
          ? h.targetValue
          : type === 'numeric'
            ? 1
            : undefined,
      targetType:
        type === 'numeric'
          ? h.targetType === 'at_most'
            ? 'at_most'
            : 'at_least'
          : undefined,
      unit: typeof h.unit === 'string' && h.unit.trim() ? h.unit.trim() : undefined,
      quickStep:
        type === 'numeric' && typeof h.quickStep === 'number' && h.quickStep > 0
          ? h.quickStep
          : undefined,
      reminders,
      sortOrder: typeof h.sortOrder === 'number' ? h.sortOrder : i,
      archived: Boolean(h.archived),
      createdAt,
    };

    habits.push(habit);
    habitIds.add(habit.id);
  }

  const entries: HabitEntry[] = [];
  for (const rawEntry of obj.entries) {
    const e = rawEntry as Record<string, unknown>;
    if (!e || typeof e !== 'object') continue;
    if (typeof e.habitId !== 'string' || !habitIds.has(e.habitId)) continue;
    if (typeof e.date !== 'string' || !isValidDateKey(e.date)) continue;
    if (!VALID_STATUS.has(e.status as EntryStatus)) continue;

    entries.push({
      id: makeEntryId(e.habitId, e.date),
      habitId: e.habitId,
      date: e.date,
      status: e.status as EntryStatus,
      value: typeof e.value === 'number' && !Number.isNaN(e.value) ? e.value : undefined,
      note: typeof e.note === 'string' && e.note.trim() ? e.note.trim() : undefined,
      updatedAt:
        typeof e.updatedAt === 'string' ? e.updatedAt : new Date().toISOString(),
    });
  }

  let sanitizedSettings: Partial<AppSettings> | undefined;
  if (obj.settings && typeof obj.settings === 'object') {
    const raw = obj.settings as Record<string, unknown>;
    const clean: Partial<AppSettings> = {};
    if (raw.theme === 'system' || raw.theme === 'light' || raw.theme === 'dark') {
      clean.theme = raw.theme;
    }
    if (raw.viewMode === 'grouped' || raw.viewMode === 'list') {
      clean.viewMode = raw.viewMode;
    }
    if (typeof raw.todayOnRight === 'boolean') {
      clean.todayOnRight = raw.todayOnRight;
    }
    if (raw.weekStartsOn === 0 || raw.weekStartsOn === 1) {
      clean.weekStartsOn = raw.weekStartsOn;
    }
    if (typeof raw.requireLongPressForBoolean === 'boolean') {
      clean.requireLongPressForBoolean = raw.requireLongPressForBoolean;
    }
    if (typeof raw.dailyReminderEnabled === 'boolean') {
      clean.dailyReminderEnabled = raw.dailyReminderEnabled;
    }
    if (typeof raw.dailyReminderTime === 'string' && isValidTimeHHMM(raw.dailyReminderTime)) {
      clean.dailyReminderTime = raw.dailyReminderTime.trim();
    }
    if (typeof raw.dailyReminderMessage === 'string' && raw.dailyReminderMessage.trim()) {
      clean.dailyReminderMessage = raw.dailyReminderMessage.trim();
    }
    if (typeof raw.smartSilenceCompleted === 'boolean') {
      clean.smartSilenceCompleted = raw.smartSilenceCompleted;
    }
    if (typeof raw.pushServerUrl === 'string' && raw.pushServerUrl.trim()) {
      clean.pushServerUrl = raw.pushServerUrl.trim();
    }
    if (Object.keys(clean).length > 0) {
      sanitizedSettings = clean;
    }
  }

  return {
    habits,
    entries,
    settings: sanitizedSettings,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : undefined,
  };
}

function csvEscape(cell: string | number | undefined | null): string {
  const str = cell === undefined || cell === null ? '' : String(cell);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const STATUS_LABEL_PT: Record<EntryStatus, string> = {
  done: 'Feito',
  partial: 'Parcial',
  skipped: 'Pulado',
  none: 'Nota',
};

const PERIOD_LABEL_PT: Record<TimeOfDay, string> = {
  morning: 'Manhã',
  afternoon: 'Tarde',
  evening: 'Noite',
  anytime: 'Qualquer hora',
};

export function exportHistoryCsv(habits: Habit[], entries: HabitEntry[]): string {
  const habitMap = new Map(habits.map((h) => [h.id, h]));
  const header = [
    'data',
    'habito',
    'periodo',
    'tipo',
    'status',
    'valor',
    'meta',
    'unidade',
    'nota',
  ];

  const sorted = [...entries].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.habitId.localeCompare(b.habitId);
  });

  const rows = [header.join(',')];
  for (const entry of sorted) {
    const habit = habitMap.get(entry.habitId);
    if (!habit) continue;
    rows.push(
      [
        csvEscape(entry.date),
        csvEscape(habit.name),
        csvEscape(PERIOD_LABEL_PT[habit.timeOfDay]),
        csvEscape(habit.type === 'numeric' ? 'Numérico' : 'Sim/Não'),
        csvEscape(STATUS_LABEL_PT[entry.status]),
        csvEscape(entry.value ?? ''),
        csvEscape(habit.targetValue ?? ''),
        csvEscape(habit.unit ?? ''),
        csvEscape(entry.note ?? ''),
      ].join(','),
    );
  }

  // UTF-8 BOM so Excel displays Portuguese accents properly
  return `\uFEFF${rows.join('\r\n')}`;
}

export function triggerFileDownload(
  content: string,
  filename: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
