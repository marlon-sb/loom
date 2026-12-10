export type HabitType = 'boolean' | 'numeric';

export type TargetType = 'at_least' | 'at_most';

export type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'anytime';

export type HabitColorKey =
  | 'terracotta'
  | 'sage'
  | 'slate'
  | 'amber'
  | 'coral'
  | 'teal'
  | 'plum'
  | 'olive'
  | 'cobalt'
  | 'graphite';

export type HabitFrequency =
  | { kind: 'daily' }
  | { kind: 'weekdays'; days: number[] }
  | { kind: 'times_per_week'; count: number }
  | { kind: 'interval'; everyDays: number }
  | { kind: 'times_per_month'; count: number };

export interface Habit {
  id: string;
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
  sortOrder: number;
  archived: boolean;
  createdAt: string; // YYYY-MM-DD
}

export type EntryStatus = 'done' | 'skipped' | 'partial' | 'none';

export interface HabitEntry {
  id: string; // `${habitId}::${date}`
  habitId: string;
  date: string; // YYYY-MM-DD
  status: EntryStatus;
  value?: number;
  note?: string;
  updatedAt: string; // ISO timestamp
}

export type ThemeMode = 'system' | 'light' | 'dark';

export type ViewMode = 'grouped' | 'list';

export interface AppSettings {
  theme: ThemeMode;
  viewMode: ViewMode;
  todayOnRight: boolean;
  weekStartsOn: 0 | 1;
  requireLongPressForBoolean: boolean;
  demoMode: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  viewMode: 'grouped',
  todayOnRight: true,
  weekStartsOn: 1,
  requireLongPressForBoolean: false,
  demoMode: false,
};

export type CellVisualState =
  | 'done'
  | 'partial'
  | 'skipped'
  | 'missed'
  | 'rest'
  | 'future';

export interface DayEvaluation {
  date: string;
  state: CellVisualState;
  ratio: number; // 0..1
  expected: boolean;
  entry?: HabitEntry;
}

export interface ScorePoint {
  date: string;
  score: number; // 0..1
}

export interface WeekdayStat {
  weekday: number; // 0..6 (Sun..Sat)
  shortLabel: string;
  completed: number;
  expected: number;
  rate: number; // 0..1
}

export interface PeriodBar {
  key: string;
  label: string;
  count: number;
  totalValue: number;
  targetCount: number;
}

export interface HabitStats {
  score: number; // 0..1
  scorePercent: number; // 0..100
  currentStreak: number;
  bestStreak: number;
  totalDone: number;
  totalSkipped: number;
  totalValue: number;
  currentWeekDone: number;
  currentWeekTarget: number | null;
  currentMonthDone: number;
  currentMonthTarget: number | null;
  scoreHistory: ScorePoint[];
  weekdayStats: WeekdayStat[];
  weeklyBars: PeriodBar[];
  monthlyBars: PeriodBar[];
  notesTimeline: HabitEntry[];
  evaluationsByDate: Record<string, DayEvaluation>;
}

export interface BackupPayloadV1 {
  schemaVersion: 1;
  app: 'loom';
  exportedAt: string;
  habits: Habit[];
  entries: HabitEntry[];
  settings?: Partial<AppSettings>;
}
