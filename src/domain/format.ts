import { getWeekdayShortPt } from './dates';
import type { Habit, HabitFrequency } from './types';

export function formatFrequencyLabel(freq: HabitFrequency): string {
  switch (freq.kind) {
    case 'daily':
      return 'Todo dia';
    case 'weekdays': {
      const sorted = [...new Set(freq.days)].sort((a, b) => {
        // Order Mon..Sat..Sun
        const oa = a === 0 ? 7 : a;
        const ob = b === 0 ? 7 : b;
        return oa - ob;
      });
      if (sorted.length === 7) return 'Todo dia';
      if (
        sorted.length === 5 &&
        sorted.every((d, idx) => d === idx + 1)
      ) {
        return 'Seg a Sex';
      }
      if (sorted.length === 2 && sorted[0] === 6 && sorted[1] === 0) {
        return 'Fins de semana';
      }
      return sorted.map((d) => getWeekdayShortPt(d)).join(', ');
    }
    case 'times_per_week':
      return freq.count === 1 ? '1x por semana' : `${freq.count}x por semana`;
    case 'interval':
      return freq.everyDays === 2
        ? 'Dia sim, dia não'
        : `A cada ${freq.everyDays} dias`;
    case 'times_per_month':
      return freq.count === 1 ? '1x por mês' : `${freq.count}x por mês`;
  }
}

export function formatCompactNumber(value: number): string {
  if (Math.abs(value) >= 10000) {
    const k = value / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1).replace('.', ',')}k`;
  }
  if (Number.isInteger(value)) return String(value);
  const rounded = Math.round(value * 100) / 100;
  return String(rounded).replace('.', ',');
}

export function formatNumericGoal(habit: Habit): string {
  if (habit.type !== 'numeric') return '';
  const target = formatCompactNumber(habit.targetValue ?? 1);
  const unit = habit.unit ? ` ${habit.unit}` : '';
  if (habit.targetType === 'at_most') {
    return `≤ ${target}${unit}`;
  }
  return `${target}${unit}`;
}

export function formatStreakDays(count: number): string {
  return count === 1 ? '1 dia' : `${count} dias`;
}
