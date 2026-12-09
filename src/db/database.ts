import Dexie, { type EntityTable } from 'dexie';
import type { AppSettings, Habit, HabitEntry } from '../domain/types';

export interface SettingsRow {
  key: string;
  value: unknown;
}

class LoomDatabase extends Dexie {
  habits!: EntityTable<Habit, 'id'>;
  entries!: EntityTable<HabitEntry, 'id'>;
  settings!: EntityTable<SettingsRow, 'key'>;

  constructor() {
    super('loom_habits_v1');
    this.version(1).stores({
      habits: 'id, sortOrder, archived, timeOfDay',
      entries: 'id, habitId, date, [habitId+date]',
      settings: 'key',
    });
  }
}

export const db = new LoomDatabase();

export const SETTINGS_DOC_KEY = 'app_settings';

export async function readSettingsDoc(): Promise<Partial<AppSettings> | undefined> {
  const row = await db.settings.get(SETTINGS_DOC_KEY);
  return row?.value as Partial<AppSettings> | undefined;
}
