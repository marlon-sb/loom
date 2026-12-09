import type { TimeOfDay } from './types';

const WEEKDAY_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;
const WEEKDAY_FULL_PT = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
] as const;

const MONTH_SHORT_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
] as const;

const MONTH_FULL_PT = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function toDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function isValidDateKey(key: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const parsed = parseDateKey(key);
  return toDateKey(parsed) === key;
}

export function todayKey(now: Date = new Date()): string {
  return toDateKey(now);
}

export function addDays(key: string, delta: number): string {
  const dt = parseDateKey(key);
  dt.setDate(dt.getDate() + delta);
  return toDateKey(dt);
}

export function diffDays(fromKey: string, toKey: string): number {
  const a = parseDateKey(fromKey);
  const b = parseDateKey(toKey);
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.round((b.getTime() - a.getTime()) / msPerDay);
}

export function getWeekday(key: string): number {
  return parseDateKey(key).getDay();
}

export function startOfWeek(key: string, weekStartsOn: 0 | 1): string {
  const wd = getWeekday(key);
  const offset = (wd - weekStartsOn + 7) % 7;
  return addDays(key, -offset);
}

export function endOfWeek(key: string, weekStartsOn: 0 | 1): string {
  return addDays(startOfWeek(key, weekStartsOn), 6);
}

export function startOfMonth(key: string): string {
  return `${key.slice(0, 7)}-01`;
}

export function endOfMonth(key: string): string {
  const [y, m] = key.split('-').map(Number);
  const last = new Date(y, m, 0, 12, 0, 0, 0);
  return toDateKey(last);
}

export function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

export function dateRange(startKey: string, endKey: string): string[] {
  if (startKey > endKey) return [];
  const result: string[] = [];
  let cursor = startKey;
  while (cursor <= endKey) {
    result.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return result;
}

export function getWeekdayShortPt(weekday: number): string {
  return WEEKDAY_SHORT_PT[((weekday % 7) + 7) % 7];
}

export function formatWeekdayShort(key: string): string {
  return getWeekdayShortPt(getWeekday(key));
}

export function formatDayNumber(key: string): string {
  return String(Number(key.slice(8, 10)));
}

export function formatMonthShortPt(monthIndex0: number): string {
  return MONTH_SHORT_PT[((monthIndex0 % 12) + 12) % 12];
}

export function formatDayMonthShort(key: string): string {
  const d = Number(key.slice(8, 10));
  const m = Number(key.slice(5, 7)) - 1;
  return `${d} ${formatMonthShortPt(m).toLowerCase()}`;
}

export function formatFullDatePt(key: string): string {
  const dt = parseDateKey(key);
  const wd = WEEKDAY_FULL_PT[dt.getDay()];
  const day = dt.getDate();
  const month = MONTH_FULL_PT[dt.getMonth()];
  return `${wd}, ${day} de ${month}`;
}

export function formatMonthYearPt(key: string): string {
  const dt = parseDateKey(key);
  const month = MONTH_FULL_PT[dt.getMonth()];
  const capitalized = month.charAt(0).toUpperCase() + month.slice(1);
  return `${capitalized} ${dt.getFullYear()}`;
}

export function getCurrentTimeOfDay(now: Date = new Date()): Exclude<TimeOfDay, 'anytime'> {
  const hour = now.getHours();
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  return 'evening';
}

export function makeEntryId(habitId: string, date: string): string {
  return `${habitId}::${date}`;
}
