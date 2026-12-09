import type { HabitColorKey, TimeOfDay } from './types';

export interface EditorialColor {
  key: HabitColorKey;
  label: string;
  swatchLight: string;
  swatchDark: string;
}

export const HABIT_COLORS: readonly EditorialColor[] = [
  { key: 'terracotta', label: 'Terracota', swatchLight: '#C2593F', swatchDark: '#D9785F' },
  { key: 'sage', label: 'Sálvia', swatchLight: '#3D7A5A', swatchDark: '#5BA37C' },
  { key: 'slate', label: 'Azul Ardósia', swatchLight: '#3B678C', swatchDark: '#6394BE' },
  { key: 'amber', label: 'Âmbar', swatchLight: '#B7791F', swatchDark: '#D69E3D' },
  { key: 'coral', label: 'Coral', swatchLight: '#C94B5B', swatchDark: '#E0707E' },
  { key: 'teal', label: 'Petróleo', swatchLight: '#287A7C', swatchDark: '#4AA4A6' },
  { key: 'plum', label: 'Ameixa', swatchLight: '#7D4B6D', swatchDark: '#A87397' },
  { key: 'olive', label: 'Oliva', swatchLight: '#6B7A33', swatchDark: '#8FA14B' },
  { key: 'cobalt', label: 'Cobalto', swatchLight: '#38569C', swatchDark: '#6785CC' },
  { key: 'graphite', label: 'Grafite', swatchLight: '#57534E', swatchDark: '#948E87' },
] as const;

export const HABIT_COLOR_KEYS: readonly HabitColorKey[] = HABIT_COLORS.map((c) => c.key);

export interface TimeOfDayMeta {
  key: TimeOfDay;
  label: string;
  shortLabel: string;
  hint: string;
}

export const TIME_OF_DAY_ORDER: readonly TimeOfDay[] = [
  'morning',
  'afternoon',
  'evening',
  'anytime',
] as const;

export const TIME_OF_DAY_META: Record<TimeOfDay, TimeOfDayMeta> = {
  morning: {
    key: 'morning',
    label: 'Manhã',
    shortLabel: 'Manhã',
    hint: 'Para começar o dia no ritmo certo',
  },
  afternoon: {
    key: 'afternoon',
    label: 'Tarde',
    shortLabel: 'Tarde',
    hint: 'Energia e constância no meio do dia',
  },
  evening: {
    key: 'evening',
    label: 'Noite',
    shortLabel: 'Noite',
    hint: 'Desacelerar e encerrar bem o dia',
  },
  anytime: {
    key: 'anytime',
    label: 'Qualquer hora',
    shortLabel: 'Livre',
    hint: 'Flexível ao longo do dia',
  },
};

export function habitColorVar(color: HabitColorKey): string {
  return `var(--habit-${color})`;
}

export function habitSoftVar(color: HabitColorKey): string {
  return `var(--habit-${color}-soft)`;
}
