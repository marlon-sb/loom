import {
  addDays,
  dateRange,
  diffDays,
  endOfMonth,
  endOfWeek,
  formatDayMonthShort,
  formatMonthShortPt,
  getWeekday,
  getWeekdayShortPt,
  startOfMonth,
  startOfWeek,
  todayKey,
} from './dates';
import type {
  CellVisualState,
  DayEvaluation,
  Habit,
  HabitEntry,
  HabitFrequency,
  HabitStats,
  PeriodBar,
  ScorePoint,
  WeekdayStat,
} from './types';

/**
 * Effective daily frequency f in (0, 1] used to calibrate Loop's EMA half-life.
 */
export function getFrequencyRatio(frequency: HabitFrequency): number {
  switch (frequency.kind) {
    case 'daily':
      return 1;
    case 'weekdays': {
      const unique = new Set(frequency.days.filter((d) => d >= 0 && d <= 6));
      return Math.max(1, unique.size) / 7;
    }
    case 'times_per_week':
      return Math.min(7, Math.max(1, frequency.count)) / 7;
    case 'interval':
      return 1 / Math.max(1, frequency.everyDays);
    case 'times_per_month':
      return Math.min(31, Math.max(1, frequency.count)) / 30;
  }
}

/**
 * Per-expected-day EMA multiplier calibrated so that a habit at frequency f
 * takes the exact same calendar time to reach 50% / 80% as Loop Habit Tracker's
 * 0.5^(sqrt(f)/13) per-calendar-day smoothing.
 *
 * Since there are N*f expected sessions in N calendar days:
 *   (m_exp)^(N * f) = (0.5^(sqrt(f) / 13))^N  =>  m_exp = 0.5^(1 / (13 * sqrt(f)))
 */
export function getExpectedDayMultiplier(frequency: HabitFrequency): number {
  const f = getFrequencyRatio(frequency);
  return Math.pow(0.5, 1 / (13.0 * Math.sqrt(f)));
}

/**
 * Computes completion ratio in [0, 1] and completion boolean for a single entry.
 */
export function evaluateEntryValue(
  habit: Habit,
  entry: HabitEntry | undefined,
): { ratio: number; isDone: boolean; isSkipped: boolean; isPartial: boolean } {
  if (!entry) {
    return { ratio: 0, isDone: false, isSkipped: false, isPartial: false };
  }
  if (entry.status === 'skipped') {
    return { ratio: 0, isDone: false, isSkipped: true, isPartial: false };
  }

  if (habit.type === 'boolean') {
    const done = entry.status === 'done';
    return { ratio: done ? 1 : 0, isDone: done, isSkipped: false, isPartial: false };
  }

  // Numeric habit
  const target = habit.targetValue ?? 1;
  const targetType = habit.targetType ?? 'at_least';
  const value = entry.value;

  if (value === undefined || Number.isNaN(value)) {
    const done = entry.status === 'done';
    return { ratio: done ? 1 : 0, isDone: done, isSkipped: false, isPartial: false };
  }

  if (targetType === 'at_most') {
    if (value <= target) {
      return { ratio: 1, isDone: true, isSkipped: false, isPartial: false };
    }
    const denominator = Math.max(target, 1);
    const ratio = Math.max(0, 1 - (value - target) / denominator);
    return {
      ratio,
      isDone: false,
      isSkipped: false,
      isPartial: true,
    };
  }

  // at_least
  const safeTarget = Math.max(0.0001, target);
  if (value <= 0) {
    return { ratio: 0, isDone: false, isSkipped: false, isPartial: false };
  }
  if (value >= safeTarget) {
    return { ratio: 1, isDone: true, isSkipped: false, isPartial: false };
  }
  return {
    ratio: Math.min(1, value / safeTarget),
    isDone: false,
    isSkipped: false,
    isPartial: true,
  };
}

export function deriveEntryStatus(
  habit: Habit,
  value: number | undefined,
): 'done' | 'partial' | null {
  if (value === undefined || Number.isNaN(value)) return null;
  const target = habit.targetValue ?? 1;
  const targetType = habit.targetType ?? 'at_least';

  if (targetType === 'at_most') {
    if (value < 0) return null;
    return value <= target ? 'done' : 'partial';
  }

  if (value <= 0) return null;
  return value >= target ? 'done' : 'partial';
}

interface QuotaBucketInfo {
  doneCount: number;
  skippedCount: number;
  quota: number;
  endDate: string;
  missedSlots: number;
  missedDates: Set<string>;
}

function buildQuotaBuckets(
  habit: Habit,
  entriesByDate: Map<string, HabitEntry>,
  allDates: string[],
  today: string,
  weekStartsOn: 0 | 1,
): Map<string, QuotaBucketInfo> {
  const buckets = new Map<string, QuotaBucketInfo>();
  if (
    habit.frequency.kind !== 'times_per_week' &&
    habit.frequency.kind !== 'times_per_month'
  ) {
    return buckets;
  }

  const isWeekly = habit.frequency.kind === 'times_per_week';
  const quota = habit.frequency.count;

  // Group dates by period key (start of week or start of month)
  const periodDates = new Map<string, string[]>();
  for (const d of allDates) {
    const key = isWeekly ? startOfWeek(d, weekStartsOn) : startOfMonth(d);
    const list = periodDates.get(key);
    if (list) list.push(d);
    else periodDates.set(key, [d]);
  }

  for (const [periodKey, datesInHistory] of periodDates.entries()) {
    const pEnd = isWeekly ? endOfWeek(periodKey, weekStartsOn) : endOfMonth(periodKey);
    const fullPeriodDays = diffDays(periodKey, pEnd) + 1;
    // Scale quota proportionally only for the very first partial period if habit started mid-period
    const activeStart = datesInHistory[0];
    const activeSpan = diffDays(activeStart, pEnd) + 1;
    const effectivePeriodQuota =
      activeStart > periodKey
        ? Math.max(1, Math.min(quota, Math.round((quota * activeSpan) / fullPeriodDays)))
        : quota;

    let doneCount = 0;
    let skippedCount = 0;
    const unloggedPastDates: string[] = [];

    for (const d of datesInHistory) {
      const ev = evaluateEntryValue(habit, entriesByDate.get(d));
      if (ev.isDone) {
        doneCount += 1;
      } else if (ev.isSkipped) {
        skippedCount += 1;
      } else if (d < today) {
        unloggedPastDates.push(d);
      }
    }

    const neededAfterSkips = Math.max(0, effectivePeriodQuota - skippedCount);
    const remainingDaysIncludingToday = pEnd >= today ? diffDays(today, pEnd) + 1 : 0;
    const maxPossibleCompletions = doneCount + remainingDaysIncludingToday;

    let missedSlots = 0;
    if (pEnd < today) {
      // Completed past period
      missedSlots = Math.max(0, neededAfterSkips - doneCount);
    } else if (maxPossibleCompletions < neededAfterSkips) {
      // Even doing every remaining day in this current period won't reach quota
      missedSlots = neededAfterSkips - maxPossibleCompletions;
    }

    // Assign missed slots to the last `missedSlots` unlogged past days of that period
    const missedDates = new Set<string>();
    if (missedSlots > 0 && unloggedPastDates.length > 0) {
      const take = Math.min(missedSlots, unloggedPastDates.length);
      for (let i = unloggedPastDates.length - take; i < unloggedPastDates.length; i++) {
        missedDates.add(unloggedPastDates[i]);
      }
    }

    buckets.set(periodKey, {
      doneCount,
      skippedCount,
      quota: effectivePeriodQuota,
      endDate: pEnd,
      missedSlots,
      missedDates,
    });
  }

  return buckets;
}

export interface ComputeStatsOptions {
  today?: string;
  weekStartsOn?: 0 | 1;
  /** Earliest date to ensure evaluations exist for (e.g. grid / heatmap range). */
  evaluateFrom?: string;
}

export function computeHabitStats(
  habit: Habit,
  entries: HabitEntry[],
  options: ComputeStatsOptions = {},
): HabitStats {
  const today = options.today ?? todayKey();
  const weekStartsOn = options.weekStartsOn ?? 1;

  const entriesByDate = new Map<string, HabitEntry>();
  let earliestEntryDate: string | null = null;

  for (const entry of entries) {
    if (entry.habitId !== habit.id) continue;
    entriesByDate.set(entry.date, entry);
    if (!earliestEntryDate || entry.date < earliestEntryDate) {
      earliestEntryDate = entry.date;
    }
  }

  const startDate =
    earliestEntryDate && earliestEntryDate < habit.createdAt
      ? earliestEntryDate
      : habit.createdAt <= today
        ? habit.createdAt
        : today;

  const historyDates = dateRange(startDate, today);
  const multiplier = getExpectedDayMultiplier(habit.frequency);
  const quotaBuckets = buildQuotaBuckets(
    habit,
    entriesByDate,
    historyDates,
    today,
    weekStartsOn,
  );

  const evaluationsByDate: Record<string, DayEvaluation> = {};
  const scoreHistory: ScorePoint[] = [];

  // Weekday statistics accumulator (0..6)
  const weekdayDone = [0, 0, 0, 0, 0, 0, 0];
  const weekdayExpected = [0, 0, 0, 0, 0, 0, 0];

  let score = 0;
  let currentStreak = 0;
  let bestStreak = 0;
  let totalDone = 0;
  let totalSkipped = 0;
  let totalValue = 0;

  // Dynamic tracker for `interval` habits
  let daysSinceLastIntervalAnchor =
    habit.frequency.kind === 'interval' ? habit.frequency.everyDays : 0;

  // Track quota period boundaries for streak reset on missed weeks/months
  const weekdaySet =
    habit.frequency.kind === 'weekdays' ? new Set(habit.frequency.days) : null;

  for (const date of historyDates) {
    const entry = entriesByDate.get(date);
    const ev = evaluateEntryValue(habit, entry);
    const isToday = date === today;
    const wd = getWeekday(date);

    if (ev.isDone) {
      totalDone += 1;
    } else if (ev.isSkipped) {
      totalSkipped += 1;
    }
    if (entry?.value !== undefined && !Number.isNaN(entry.value) && !ev.isSkipped) {
      totalValue += entry.value;
    }

    // Determine whether this date is an expected session & update score/streak
    let expected = true;
    let state: CellVisualState = 'missed';

    if (habit.frequency.kind === 'daily') {
      expected = true;
      if (ev.isSkipped) {
        state = 'skipped';
        // Score freezes, streak bridges
      } else if (ev.isDone) {
        state = 'done';
        score = score * multiplier + 1 * (1 - multiplier);
        currentStreak += 1;
        if (currentStreak > bestStreak) bestStreak = currentStreak;
      } else if (ev.isPartial) {
        state = 'partial';
        if (isToday) {
          score = Math.max(score, score * multiplier + ev.ratio * (1 - multiplier));
        } else {
          score = score * multiplier + ev.ratio * (1 - multiplier);
          currentStreak = 0;
        }
      } else {
        state = 'missed';
        if (!isToday) {
          score = score * multiplier;
          currentStreak = 0;
        }
      }
    } else if (habit.frequency.kind === 'weekdays') {
      expected = weekdaySet ? weekdaySet.has(wd) : true;
      if (ev.isSkipped) {
        state = 'skipped';
      } else if (ev.isDone) {
        state = 'done';
        if (expected) {
          score = score * multiplier + 1 * (1 - multiplier);
        } else {
          // Bonus completion on a rest day never hurts score
          score = Math.max(score, score * multiplier + 1 * (1 - multiplier));
        }
        currentStreak += 1;
        if (currentStreak > bestStreak) bestStreak = currentStreak;
      } else if (ev.isPartial) {
        state = 'partial';
        if (expected && !isToday) {
          score = score * multiplier + ev.ratio * (1 - multiplier);
          currentStreak = 0;
        } else {
          score = Math.max(score, score * multiplier + ev.ratio * (1 - multiplier));
        }
      } else if (!expected) {
        state = 'rest';
      } else {
        state = 'missed';
        if (!isToday) {
          score = score * multiplier;
          currentStreak = 0;
        }
      }
    } else if (habit.frequency.kind === 'interval') {
      const every = Math.max(1, habit.frequency.everyDays);
      expected = daysSinceLastIntervalAnchor >= every;

      if (ev.isSkipped) {
        state = 'skipped';
        daysSinceLastIntervalAnchor = 1;
      } else if (ev.isDone) {
        state = 'done';
        score = expected
          ? score * multiplier + 1 * (1 - multiplier)
          : Math.max(score, score * multiplier + 1 * (1 - multiplier));
        currentStreak += 1;
        if (currentStreak > bestStreak) bestStreak = currentStreak;
        daysSinceLastIntervalAnchor = 1;
      } else if (ev.isPartial) {
        state = 'partial';
        if (expected && !isToday) {
          score = score * multiplier + ev.ratio * (1 - multiplier);
          currentStreak = 0;
        } else {
          score = Math.max(score, score * multiplier + ev.ratio * (1 - multiplier));
        }
        daysSinceLastIntervalAnchor += 1;
      } else if (!expected) {
        state = 'rest';
        daysSinceLastIntervalAnchor += 1;
      } else {
        state = 'missed';
        if (!isToday) {
          score = score * multiplier;
          currentStreak = 0;
        }
        daysSinceLastIntervalAnchor += 1;
      }
    } else {
      // times_per_week or times_per_month
      const periodKey =
        habit.frequency.kind === 'times_per_week'
          ? startOfWeek(date, weekStartsOn)
          : startOfMonth(date);
      const bucket = quotaBuckets.get(periodKey);
      const quotaAlreadyMet = bucket
        ? bucket.doneCount + bucket.skippedCount >= bucket.quota
        : false;
      const isMarkedMissedSlot = bucket ? bucket.missedDates.has(date) : false;

      if (ev.isSkipped) {
        state = 'skipped';
        expected = false;
      } else if (ev.isDone) {
        state = 'done';
        expected = true;
        score = score * multiplier + 1 * (1 - multiplier);
        currentStreak += 1;
        if (currentStreak > bestStreak) bestStreak = currentStreak;
      } else if (ev.isPartial) {
        state = 'partial';
        expected = !quotaAlreadyMet;
        score = Math.max(score, score * multiplier + ev.ratio * (1 - multiplier));
        if (isMarkedMissedSlot && !isToday) {
          score = score * multiplier + ev.ratio * (1 - multiplier);
        }
      } else if (isMarkedMissedSlot) {
        state = 'missed';
        expected = true;
        score = score * multiplier;
      } else {
        state = quotaAlreadyMet || !isToday ? 'rest' : 'missed';
        expected = !quotaAlreadyMet && isToday;
      }

      // If this date is the end of a past period that missed its quota, break streak
      if (bucket && date === bucket.endDate && date < today && bucket.missedSlots > 0) {
        currentStreak = 0;
      }
    }

    // Weekday stats: count all past days + today if already done/partial
    if (!ev.isSkipped && (!isToday || ev.isDone)) {
      if (expected || ev.isDone) {
        weekdayExpected[wd] += 1;
        if (ev.isDone) weekdayDone[wd] += 1;
      }
    }

    evaluationsByDate[date] = {
      date,
      state,
      ratio: ev.ratio,
      expected,
      entry,
    };

    scoreHistory.push({
      date,
      score: Math.max(0, Math.min(1, score)),
    });
  }

  // Ensure pre-creation dates requested for grid/heatmap have clean 'rest' evaluations
  if (options.evaluateFrom && options.evaluateFrom < startDate) {
    const preDates = dateRange(options.evaluateFrom, addDays(startDate, -1));
    for (const d of preDates) {
      if (!evaluationsByDate[d]) {
        const expectedOnWeekday =
          habit.frequency.kind === 'weekdays'
            ? habit.frequency.days.includes(getWeekday(d))
            : habit.frequency.kind === 'daily';
        evaluationsByDate[d] = {
          date: d,
          state: expectedOnWeekday ? 'missed' : 'rest',
          ratio: 0,
          expected: expectedOnWeekday,
        };
      }
    }
  }

  // Current week & month progress counters
  const thisWeekStart = startOfWeek(today, weekStartsOn);
  const thisWeekDates = dateRange(thisWeekStart, today);
  let currentWeekDone = 0;
  for (const d of thisWeekDates) {
    if (evaluationsByDate[d]?.state === 'done') currentWeekDone += 1;
  }

  const thisMonthStart = startOfMonth(today);
  const thisMonthDates = dateRange(thisMonthStart, today);
  let currentMonthDone = 0;
  for (const d of thisMonthDates) {
    if (evaluationsByDate[d]?.state === 'done') currentMonthDone += 1;
  }

  let currentWeekTarget: number | null = null;
  let currentMonthTarget: number | null = null;
  if (habit.frequency.kind === 'times_per_week') {
    currentWeekTarget = habit.frequency.count;
  } else if (habit.frequency.kind === 'weekdays') {
    currentWeekTarget = habit.frequency.days.length;
  } else if (habit.frequency.kind === 'times_per_month') {
    currentMonthTarget = habit.frequency.count;
  }

  // Weekday stats ordered starting from weekStartsOn
  const weekdayOrder =
    weekStartsOn === 1 ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6];
  const weekdayStats: WeekdayStat[] = weekdayOrder.map((wd) => ({
    weekday: wd,
    shortLabel: getWeekdayShortPt(wd),
    completed: weekdayDone[wd],
    expected: weekdayExpected[wd],
    rate: weekdayExpected[wd] > 0 ? weekdayDone[wd] / weekdayExpected[wd] : 0,
  }));

  // Last 12 weeks bar data
  const weeklyBars: PeriodBar[] = [];
  const targetPerWeek =
    habit.frequency.kind === 'daily'
      ? 7
      : habit.frequency.kind === 'weekdays'
        ? Math.max(1, habit.frequency.days.length)
        : habit.frequency.kind === 'times_per_week'
          ? habit.frequency.count
          : habit.frequency.kind === 'interval'
            ? Math.max(1, Math.round(7 / habit.frequency.everyDays))
            : Math.max(1, Math.round((habit.frequency.count * 7) / 30));

  for (let i = 11; i >= 0; i--) {
    const wStart = addDays(thisWeekStart, -i * 7);
    const wEnd = addDays(wStart, 6);
    const boundedEnd = wEnd > today ? today : wEnd;
    let count = 0;
    let sumVal = 0;
    for (const d of dateRange(wStart, boundedEnd)) {
      const cell = evaluationsByDate[d];
      if (cell?.state === 'done') count += 1;
      if (cell?.entry?.value !== undefined && cell.entry.status !== 'skipped') {
        sumVal += cell.entry.value;
      }
    }
    weeklyBars.push({
      key: wStart,
      label: formatDayMonthShort(wStart),
      count,
      totalValue: Math.round(sumVal * 100) / 100,
      targetCount: targetPerWeek,
    });
  }

  // Last 12 months bar data
  const monthlyBars: PeriodBar[] = [];
  const [todayYear, todayMonth] = today.split('-').map(Number);
  const targetPerMonth =
    habit.frequency.kind === 'times_per_month'
      ? habit.frequency.count
      : Math.max(1, Math.round(getFrequencyRatio(habit.frequency) * 30));

  for (let i = 11; i >= 0; i--) {
    const dt = new Date(todayYear, todayMonth - 1 - i, 1, 12, 0, 0, 0);
    const mYear = dt.getFullYear();
    const mMonth = dt.getMonth();
    const mKey = `${mYear}-${String(mMonth + 1).padStart(2, '0')}`;
    const mStart = `${mKey}-01`;
    const mEnd = endOfMonth(mStart);
    const boundedEnd = mEnd > today ? today : mEnd;
    let count = 0;
    let sumVal = 0;
    for (const d of dateRange(mStart, boundedEnd)) {
      const cell = evaluationsByDate[d];
      if (cell?.state === 'done') count += 1;
      if (cell?.entry?.value !== undefined && cell.entry.status !== 'skipped') {
        sumVal += cell.entry.value;
      }
    }
    monthlyBars.push({
      key: mKey,
      label: formatMonthShortPt(mMonth),
      count,
      totalValue: Math.round(sumVal * 100) / 100,
      targetCount: targetPerMonth,
    });
  }

  // Notes timeline (newest first)
  const notesTimeline = entries
    .filter((e) => e.habitId === habit.id && e.note && e.note.trim().length > 0)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  const finalScore = Math.max(0, Math.min(1, score));

  return {
    score: finalScore,
    scorePercent: Math.round(finalScore * 100),
    currentStreak,
    bestStreak,
    totalDone,
    totalSkipped,
    totalValue: Math.round(totalValue * 100) / 100,
    currentWeekDone,
    currentWeekTarget,
    currentMonthDone,
    currentMonthTarget,
    scoreHistory,
    weekdayStats,
    weeklyBars,
    monthlyBars,
    notesTimeline,
    evaluationsByDate,
  };
}
