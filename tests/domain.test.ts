import { describe, expect, it } from 'vitest';
import {
  exportHistoryCsv,
  parseBackupJson,
  serializeBackupJson,
} from '../src/domain/backup';
import { addDays, diffDays, makeEntryId, startOfWeek } from '../src/domain/dates';
import { computeHabitStats } from '../src/domain/scoring';
import { createDemoDataset } from '../src/domain/seed';
import { DEFAULT_SETTINGS } from '../src/domain/types';
import type { Habit, HabitEntry } from '../src/domain/types';

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: 'h1',
    name: 'Meditar',
    type: 'boolean',
    color: 'sage',
    timeOfDay: 'morning',
    frequency: { kind: 'daily' },
    sortOrder: 0,
    archived: false,
    createdAt: '2026-01-01',
    ...overrides,
  };
}

function makeDone(habitId: string, date: string, extras: Partial<HabitEntry> = {}): HabitEntry {
  return {
    id: makeEntryId(habitId, date),
    habitId,
    date,
    status: 'done',
    updatedAt: '2026-01-01T10:00:00.000Z',
    ...extras,
  };
}

describe('dates utilities', () => {
  it('adds and diffs calendar days without timezone drift', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(diffDays('2026-01-01', '2026-01-14')).toBe(13);
  });

  it('computes startOfWeek correctly for Monday and Sunday starts', () => {
    // 2026-12-09 is a Wednesday
    expect(startOfWeek('2026-12-09', 1)).toBe('2026-12-07'); // Monday
    expect(startOfWeek('2026-12-09', 0)).toBe('2026-12-06'); // Sunday
  });
});

describe('Loop EMA habit strength scoring', () => {
  it('reaches ~50% after 13 consecutive daily completions and ~80% after 30', () => {
    const habit = makeHabit({ createdAt: '2026-01-01' });
    const entries13 = Array.from({ length: 13 }, (_, i) =>
      makeDone('h1', addDays('2026-01-01', i)),
    );
    const stats13 = computeHabitStats(habit, entries13, { today: '2026-01-13' });
    expect(stats13.scorePercent).toBe(50);
    expect(stats13.currentStreak).toBe(13);
    expect(stats13.bestStreak).toBe(13);

    const entries30 = Array.from({ length: 30 }, (_, i) =>
      makeDone('h1', addDays('2026-01-01', i)),
    );
    const stats30 = computeHabitStats(habit, entries30, { today: '2026-01-30' });
    expect(stats30.scorePercent).toBe(80);
    expect(stats30.currentStreak).toBe(30);
  });

  it('does not penalize today prematurely when unlogged', () => {
    const habit = makeHabit({ createdAt: '2026-01-01' });
    const entries = Array.from({ length: 13 }, (_, i) =>
      makeDone('h1', addDays('2026-01-01', i)),
    );
    // On day 14, today is not logged yet
    const stats = computeHabitStats(habit, entries, { today: '2026-01-14' });
    expect(stats.scorePercent).toBe(50);
    expect(stats.currentStreak).toBe(13);
  });

  it('freezes score and bridges streak on Pulado / Descanso (skipped) days', () => {
    const habit = makeHabit({ createdAt: '2026-01-01' });
    const entries: HabitEntry[] = [
      makeDone('h1', '2026-01-01'),
      makeDone('h1', '2026-01-02'),
      makeDone('h1', '2026-01-03'),
      {
        id: makeEntryId('h1', '2026-01-04'),
        habitId: 'h1',
        date: '2026-01-04',
        status: 'skipped',
        note: 'Dia de viagem',
        updatedAt: '2026-01-04T10:00:00.000Z',
      },
      makeDone('h1', '2026-01-05'),
    ];

    const statsBeforeSkip = computeHabitStats(habit, entries.slice(0, 3), {
      today: '2026-01-03',
    });
    const statsOnSkip = computeHabitStats(habit, entries.slice(0, 4), {
      today: '2026-01-04',
    });
    const statsAfterSkip = computeHabitStats(habit, entries, {
      today: '2026-01-05',
    });

    // Score strictly frozen on skipped day
    expect(statsOnSkip.score).toBeCloseTo(statsBeforeSkip.score, 6);
    // Streak bridged (not reset, not inflated)
    expect(statsOnSkip.currentStreak).toBe(3);
    expect(statsAfterSkip.currentStreak).toBe(4);
    expect(statsAfterSkip.totalDone).toBe(4);
    expect(statsAfterSkip.totalSkipped).toBe(1);
    expect(statsAfterSkip.notesTimeline).toHaveLength(1);
  });

  it('handles weekday-specific habits without dipping on rest days', () => {
    // Mon (1), Wed (3), Fri (5). 2026-01-05 is Monday
    const habit = makeHabit({
      createdAt: '2026-01-05',
      frequency: { kind: 'weekdays', days: [1, 3, 5] },
    });
    const entries = [
      makeDone('h1', '2026-01-05'), // Mon
      makeDone('h1', '2026-01-07'), // Wed
      makeDone('h1', '2026-01-09'), // Fri
    ];
    const statsWed = computeHabitStats(habit, entries.slice(0, 2), {
      today: '2026-01-07',
    });
    const statsThu = computeHabitStats(habit, entries.slice(0, 2), {
      today: '2026-01-08', // Thu rest day
    });
    expect(statsThu.score).toBeCloseTo(statsWed.score, 6);
    expect(statsThu.evaluationsByDate['2026-01-08'].state).toBe('rest');

    const statsSun = computeHabitStats(habit, entries, {
      today: '2026-01-11', // Sun rest day
    });
    expect(statsSun.currentStreak).toBe(3);
    expect(statsSun.scorePercent).toBeGreaterThan(20);
  });

  it('handles times_per_week habits responsively and respects weekly quota', () => {
    // Week starting Mon 2026-01-05: 3x per week
    const habit = makeHabit({
      createdAt: '2026-01-05',
      frequency: { kind: 'times_per_week', count: 3 },
    });
    const entries = [
      makeDone('h1', '2026-01-05'),
      makeDone('h1', '2026-01-07'),
      makeDone('h1', '2026-01-10'),
    ];
    const statsEndOfWeek = computeHabitStats(habit, entries, {
      today: '2026-01-11',
      weekStartsOn: 1,
    });
    expect(statsEndOfWeek.currentStreak).toBe(3);
    expect(statsEndOfWeek.currentWeekDone).toBe(3);
    expect(statsEndOfWeek.currentWeekTarget).toBe(3);
    expect(statsEndOfWeek.evaluationsByDate['2026-01-11'].state).toBe('rest');
  });

  it('evaluates numeric habits for both at_least and at_most targets', () => {
    const water = makeHabit({
      id: 'water',
      type: 'numeric',
      targetValue: 2,
      targetType: 'at_least',
      unit: 'L',
      createdAt: '2026-01-01',
    });
    const waterEntries: HabitEntry[] = [
      {
        id: makeEntryId('water', '2026-01-01'),
        habitId: 'water',
        date: '2026-01-01',
        status: 'partial',
        value: 1,
        updatedAt: '2026-01-01T12:00:00Z',
      },
      {
        id: makeEntryId('water', '2026-01-02'),
        habitId: 'water',
        date: '2026-01-02',
        status: 'done',
        value: 2.5,
        updatedAt: '2026-01-02T12:00:00Z',
      },
    ];
    const waterStats = computeHabitStats(water, waterEntries, { today: '2026-01-02' });
    expect(waterStats.evaluationsByDate['2026-01-01'].state).toBe('partial');
    expect(waterStats.evaluationsByDate['2026-01-01'].ratio).toBe(0.5);
    expect(waterStats.evaluationsByDate['2026-01-02'].state).toBe('done');
    expect(waterStats.totalValue).toBe(3.5);

    const coffee = makeHabit({
      id: 'coffee',
      type: 'numeric',
      targetValue: 2,
      targetType: 'at_most',
      unit: 'xíc',
      createdAt: '2026-01-01',
    });
    const coffeeEntries: HabitEntry[] = [
      {
        id: makeEntryId('coffee', '2026-01-01'),
        habitId: 'coffee',
        date: '2026-01-01',
        status: 'done',
        value: 2,
        updatedAt: '2026-01-01T12:00:00Z',
      },
      {
        id: makeEntryId('coffee', '2026-01-02'),
        habitId: 'coffee',
        date: '2026-01-02',
        status: 'partial',
        value: 3,
        updatedAt: '2026-01-02T12:00:00Z',
      },
    ];
    const coffeeStats = computeHabitStats(coffee, coffeeEntries, { today: '2026-01-02' });
    expect(coffeeStats.evaluationsByDate['2026-01-01'].state).toBe('done');
    expect(coffeeStats.evaluationsByDate['2026-01-02'].state).toBe('partial');
    expect(coffeeStats.evaluationsByDate['2026-01-02'].ratio).toBe(0.5);
  });
});

describe('backup JSON and CSV export', () => {
  it('round-trips demo dataset cleanly via JSON and produces valid UTF-8 CSV', () => {
    const demo = createDemoDataset('2026-12-09');
    const json = serializeBackupJson(demo.habits, demo.entries, DEFAULT_SETTINGS);
    const parsed = parseBackupJson(json);

    expect(parsed.habits.length).toBe(demo.habits.length);
    expect(parsed.entries.length).toBe(demo.entries.length);
    expect(parsed.settings?.todayOnRight).toBe(true);

    const csv = exportHistoryCsv(demo.habits, demo.entries);
    expect(csv.startsWith('\uFEFFdata,habito,periodo,tipo,status,valor,meta,unidade,nota')).toBe(
      true,
    );
    expect(csv).toContain('Pulado');
    expect(csv).toContain('Meditar 10 min');
  });

  it('rejects malformed backup JSON with friendly error', () => {
    expect(() => parseBackupJson('not json')).toThrow(/inválido/i);
    expect(() => parseBackupJson('{"schemaVersion":99}')).toThrow(/não reconhecido/i);
  });

  it('sanitizes invalid settings fields during JSON backup import', () => {
    const payload = JSON.stringify({
      schemaVersion: 1,
      app: 'loom',
      habits: [],
      entries: [],
      settings: {
        theme: 'neon-invalid',
        viewMode: 'list',
        weekStartsOn: 9,
        todayOnRight: false,
        requireLongPressForBoolean: 'yes',
      },
    });
    const parsed = parseBackupJson(payload);
    expect(parsed.settings).toEqual({
      viewMode: 'list',
      todayOnRight: false,
    });
  });
});

describe('edge-case scoring regressions', () => {
  it('marks pre-creation dates strictly as rest instead of missed', () => {
    const habit = makeHabit({
      createdAt: '2026-01-10',
      frequency: { kind: 'daily' },
    });
    const stats = computeHabitStats(habit, [], {
      today: '2026-01-10',
      evaluateFrom: '2026-01-01',
    });
    expect(stats.evaluationsByDate['2026-01-05'].state).toBe('rest');
    expect(stats.evaluationsByDate['2026-01-05'].expected).toBe(false);
    expect(stats.evaluationsByDate['2026-01-09'].state).toBe('rest');
    expect(stats.evaluationsByDate['2026-01-10'].state).toBe('missed');
  });

  it('does not double-update EMA score on partial missed-slot days in times_per_week', () => {
    // 2026-01-05 is Monday; week ends 2026-01-11 (Sunday)
    const habit = makeHabit({
      type: 'numeric',
      targetValue: 10,
      targetType: 'at_least',
      createdAt: '2026-01-05',
      frequency: { kind: 'times_per_week', count: 3 },
    });
    // Completed 2/3, plus 1 partial (5/10) on Sunday before the week ended
    const entries: HabitEntry[] = [
      { ...makeDone('h1', '2026-01-05'), value: 10 },
      { ...makeDone('h1', '2026-01-07'), value: 10 },
      {
        id: makeEntryId('h1', '2026-01-11'),
        habitId: 'h1',
        date: '2026-01-11',
        status: 'partial',
        value: 5,
        updatedAt: '2026-01-11T12:00:00Z',
      },
    ];
    const stats = computeHabitStats(habit, entries, {
      today: '2026-01-12',
      weekStartsOn: 1,
    });
    const satScore = stats.scoreHistory.find((p) => p.date === '2026-01-10')!.score;
    const sunScore = stats.scoreHistory.find((p) => p.date === '2026-01-11')!.score;
    // With 0.5 partial on Sunday and satScore ~0.15, a single EMA step increases score toward 0.5;
    // a double update would overshoot it.
    const m = Math.pow(0.5, 1 / (13 * Math.sqrt(3 / 7)));
    const expectedSingleStep = satScore * m + 0.5 * (1 - m);
    expect(sunScore).toBeCloseTo(expectedSingleStep, 6);
  });

  it('handles dynamic interval habits (every 2 days) and skips cleanly', () => {
    const habit = makeHabit({
      createdAt: '2026-01-01',
      frequency: { kind: 'interval', everyDays: 2 },
    });
    const entries: HabitEntry[] = [
      makeDone('h1', '2026-01-01'),
      // 2026-01-02 is rest
      {
        id: makeEntryId('h1', '2026-01-03'),
        habitId: 'h1',
        date: '2026-01-03',
        status: 'skipped',
        updatedAt: '2026-01-03T12:00:00Z',
      },
      // 2026-01-04 is rest after skip
      makeDone('h1', '2026-01-05'),
    ];
    const stats = computeHabitStats(habit, entries, { today: '2026-01-06' });
    expect(stats.evaluationsByDate['2026-01-02'].state).toBe('rest');
    expect(stats.evaluationsByDate['2026-01-03'].state).toBe('skipped');
    expect(stats.evaluationsByDate['2026-01-04'].state).toBe('rest');
    expect(stats.evaluationsByDate['2026-01-06'].state).toBe('rest');
    expect(stats.currentStreak).toBe(2);
  });
});


import { exportRemindersIcs } from '../src/domain/ics';
import {
  evaluateDueReminders,
  shouldFireHabitReminder,
} from '../src/domain/reminders';

describe('multi-time reminders, smart silence, and .ics export', () => {
  it('keeps firing numeric at_least reminders while partial and silences once goal is met', () => {
    const water = makeHabit({
      id: 'water',
      name: 'Beber água',
      type: 'numeric',
      targetValue: 2.5,
      targetType: 'at_least',
      unit: 'L',
      createdAt: '2026-12-01',
      reminders: [
        { id: 'r1', time: '09:30', message: 'Quanto bebeu pela manhã?', enabled: true },
        { id: 'r2', time: '15:00', message: 'E à tarde, quanto já foi?', enabled: true },
        { id: 'r3', time: '20:30', message: 'Fechamento da noite?', enabled: true },
      ],
    });

    // At 15:00 with 1.0 L logged (partial): afternoon reminder MUST still fire!
    const partialEntry: HabitEntry = {
      id: makeEntryId('water', '2026-12-10'),
      habitId: 'water',
      date: '2026-12-10',
      status: 'partial',
      value: 1,
      updatedAt: '2026-12-10T09:35:00Z',
    };
    const partialStats = computeHabitStats(water, [partialEntry], { today: '2026-12-10' });
    const fired = new Set<string>();
    const dueAfternoon = evaluateDueReminders(
      [water],
      { water: partialStats },
      { ...DEFAULT_SETTINGS, smartSilenceCompleted: true },
      new Date(2026, 11, 10, 15, 2),
      fired,
    );
    expect(dueAfternoon).toHaveLength(1);
    expect(dueAfternoon[0].prompt).toBe('E à tarde, quanto já foi?');
    expect(dueAfternoon[0].progressNote).toContain('1 L');

    // Once user hits 2.5 L (done): 20:30 reminder MUST be silenced under smartSilence!
    const doneEntry: HabitEntry = {
      ...partialEntry,
      status: 'done',
      value: 2.5,
    };
    const doneStats = computeHabitStats(water, [doneEntry], { today: '2026-12-10' });
    const dueEvening = evaluateDueReminders(
      [water],
      { water: doneStats },
      { ...DEFAULT_SETTINGS, smartSilenceCompleted: true },
      new Date(2026, 11, 10, 20, 32),
      fired,
    );
    expect(dueEvening).toHaveLength(0);
  });

  it('silences boolean reminder when done or skipped, and ignores off-schedule rest days', () => {
    const habit = makeHabit({
      id: 'med',
      name: 'Meditar',
      frequency: { kind: 'weekdays', days: [1, 3, 5] },
      reminders: [{ id: 'r1', time: '08:00', enabled: true }],
    });
    const rem = habit.reminders![0];

    expect(
      shouldFireHabitReminder(
        habit,
        rem,
        { date: '2026-12-10', state: 'rest', ratio: 0, expected: false },
        true,
      ),
    ).toBe(false);
    expect(
      shouldFireHabitReminder(
        habit,
        rem,
        { date: '2026-12-11', state: 'skipped', ratio: 0, expected: true },
        true,
      ),
    ).toBe(false);
    expect(
      shouldFireHabitReminder(
        habit,
        rem,
        { date: '2026-12-11', state: 'done', ratio: 1, expected: true },
        true,
      ),
    ).toBe(false);
    expect(
      shouldFireHabitReminder(
        habit,
        rem,
        { date: '2026-12-11', state: 'done', ratio: 1, expected: true },
        false,
      ),
    ).toBe(true);
  });

  it('exports valid RFC 5545 .ics calendar alarms with custom prompts and check-in deep links', () => {
    const demo = createDemoDataset('2026-12-10');
    const settings = {
      ...DEFAULT_SETTINGS,
      dailyReminderEnabled: true,
      dailyReminderTime: '21:00',
    };
    const { content, eventCount } = exportRemindersIcs(
      demo.habits,
      settings,
      'https://marlon-sb.github.io/loom/',
      '2026-12-10',
      new Date('2026-12-10T12:00:00Z'),
    );
    // 1 meditation + 3 water + 1 daily summary = 5 events
    expect(eventCount).toBe(5);
    expect(content).toContain('BEGIN:VCALENDAR');
    expect(content).toContain('BEGIN:VALARM');
    expect(content).toContain('Quanto de água você bebeu pela manhã até agora?');
    expect(content).toContain('https://marlon-sb.github.io/loom/?checkin=demo-agua');
    expect(content).toContain('Loom · Revisão diária de hábitos');
  });

  it('round-trips habit reminders and daily reminder settings cleanly through JSON backup', () => {
    const demo = createDemoDataset('2026-12-10');
    const customSettings = {
      ...DEFAULT_SETTINGS,
      dailyReminderEnabled: true,
      dailyReminderTime: '21:15',
      smartSilenceCompleted: true,
    };
    const json = serializeBackupJson(demo.habits, demo.entries, customSettings);
    const parsed = parseBackupJson(json);
    const water = parsed.habits.find((h) => h.id === 'demo-agua');
    expect(water?.reminders).toHaveLength(3);
    expect(water?.reminders?.[0].time).toBe('09:30');
    expect(parsed.settings?.dailyReminderEnabled).toBe(true);
    expect(parsed.settings?.dailyReminderTime).toBe('21:15');
  });
});
