import { toDateKey } from './dates';
import { formatCompactNumber, formatNumericGoal } from './format';
import type {
  AppSettings,
  DayEvaluation,
  Habit,
  HabitReminder,
  HabitStats,
} from './types';

export function isValidTimeHHMM(time: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time.trim());
}

export function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function sortRemindersByTime(reminders: HabitReminder[]): HabitReminder[] {
  return [...reminders].sort((a, b) => a.time.localeCompare(b.time));
}

export function generateReminderId(): string {
  return `rem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createThreeSlotReminders(habitType: Habit['type']): HabitReminder[] {
  if (habitType === 'numeric') {
    return [
      {
        id: generateReminderId(),
        time: '09:30',
        message: 'Quanto você registrou pela manhã até agora?',
        enabled: true,
      },
      {
        id: generateReminderId(),
        time: '15:00',
        message: 'Como está o progresso nesta tarde?',
        enabled: true,
      },
      {
        id: generateReminderId(),
        time: '20:30',
        message: 'Fechamento da noite: quanto no total hoje?',
        enabled: true,
      },
    ];
  }
  return [
    {
      id: generateReminderId(),
      time: '09:00',
      message: 'Já conseguiu fazer pela manhã?',
      enabled: true,
    },
    {
      id: generateReminderId(),
      time: '14:30',
      message: 'Passando para lembrar nesta tarde.',
      enabled: true,
    },
    {
      id: generateReminderId(),
      time: '20:30',
      message: 'Último lembrete do dia — como foi hoje?',
      enabled: true,
    },
  ];
}

export function getReminderPrompt(habit: Habit, reminder: HabitReminder): string {
  const custom = reminder.message?.trim();
  if (custom) return custom;
  const question = habit.question?.trim();
  if (question) return question;
  if (habit.type === 'numeric') {
    if (habit.targetType === 'at_most') {
      return `Como está "${habit.name}" até agora hoje?`;
    }
    return `Quanto você já fez em "${habit.name}" até agora?`;
  }
  return `Você já concluiu "${habit.name}" hoje?`;
}

export function getReminderProgressNote(
  habit: Habit,
  evaluation: DayEvaluation | undefined,
): string | null {
  if (habit.type !== 'numeric') return null;
  const current = evaluation?.entry?.value;
  if (current === undefined || evaluation?.state === 'skipped') return null;
  const unit = habit.unit ? ` ${habit.unit}` : '';
  return `Atual: ${formatCompactNumber(current)}${unit} · Meta: ${formatNumericGoal(habit)}`;
}

/**
 * Smart silencing logic:
 * - Never fires for archived habits, disabled reminders, or off-schedule rest days.
 * - When smartSilence is enabled:
 *   - Skipped (descanso) always silences remaining reminders for the day.
 *   - Boolean habits silence once marked done.
 *   - Numeric `at_least` habits silence once the goal is reached (`done`),
 *     but KEEP firing while `partial` (e.g. 1L of 2.5L water) or unlogged!
 *   - Numeric `at_most` habits (e.g. max 2 coffees) KEEP firing for afternoon/evening
 *     check-ins unless explicitly skipped, so totals can be updated across the day.
 */
export function shouldFireHabitReminder(
  habit: Habit,
  reminder: HabitReminder,
  evaluation: DayEvaluation | undefined,
  smartSilence: boolean,
): boolean {
  if (habit.archived || !reminder.enabled) return false;
  if (evaluation?.state === 'rest') return false;

  if (!smartSilence) return true;

  if (evaluation?.state === 'skipped') return false;

  if (habit.type === 'boolean') {
    return evaluation?.state !== 'done';
  }

  // Numeric habit
  const targetType = habit.targetType ?? 'at_least';
  if (targetType === 'at_least') {
    return evaluation?.state !== 'done';
  }

  // at_most stays active across check-in windows (only silenced by skip)
  return true;
}

export interface DueReminderItem {
  fireKey: string;
  kind: 'habit' | 'daily';
  time: string;
  title: string;
  prompt: string;
  progressNote?: string | null;
  habit?: Habit;
  reminderId?: string;
}

/**
 * Evaluates which reminders are due within the last `windowMinutes` (default 15 min)
 * and haven't been fired yet today.
 */
export function evaluateDueReminders(
  habits: Habit[],
  statsByHabitId: Record<string, HabitStats>,
  settings: AppSettings,
  now: Date,
  firedKeys: Set<string>,
  windowMinutes = 15,
): DueReminderItem[] {
  const dateKey = toDateKey(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const due: DueReminderItem[] = [];

  for (const habit of habits) {
    if (habit.archived || !habit.reminders || habit.reminders.length === 0) continue;
    const evaluation = statsByHabitId[habit.id]?.evaluationsByDate[dateKey];

    for (const rem of sortRemindersByTime(habit.reminders)) {
      if (!isValidTimeHHMM(rem.time)) continue;
      const fireKey = `${dateKey}::${habit.id}::${rem.id}`;
      if (firedKeys.has(fireKey)) continue;

      const remMinutes = timeToMinutes(rem.time);
      const diff = nowMinutes - remMinutes;
      if (diff < 0 || diff > windowMinutes) continue;

      if (!shouldFireHabitReminder(habit, rem, evaluation, settings.smartSilenceCompleted)) {
        continue;
      }

      due.push({
        fireKey,
        kind: 'habit',
        time: rem.time,
        title: habit.name,
        prompt: getReminderPrompt(habit, rem),
        progressNote: getReminderProgressNote(habit, evaluation),
        habit,
        reminderId: rem.id,
      });
    }
  }

  // Daily global summary reminder
  if (settings.dailyReminderEnabled && isValidTimeHHMM(settings.dailyReminderTime)) {
    const fireKey = `${dateKey}::daily-summary`;
    if (!firedKeys.has(fireKey)) {
      const remMinutes = timeToMinutes(settings.dailyReminderTime);
      const diff = nowMinutes - remMinutes;
      if (diff >= 0 && diff <= windowMinutes) {
        const pendingNames: string[] = [];
        for (const habit of habits) {
          if (habit.archived) continue;
          const ev = statsByHabitId[habit.id]?.evaluationsByDate[dateKey];
          if (!ev || (ev.state !== 'done' && ev.state !== 'skipped' && ev.state !== 'rest')) {
            pendingNames.push(habit.name);
          }
        }
        if (!settings.smartSilenceCompleted || pendingNames.length > 0) {
          const summarySuffix =
            pendingNames.length === 0
              ? 'Todos os hábitos previstos para hoje já foram concluídos.'
              : pendingNames.length === 1
                ? `Falta 1 hábito hoje: ${pendingNames[0]}.`
                : `Faltam ${pendingNames.length} hábitos hoje: ${pendingNames.slice(0, 3).join(', ')}${
                    pendingNames.length > 3 ? '…' : '.'
                  }`;
          due.push({
            fireKey,
            kind: 'daily',
            time: settings.dailyReminderTime,
            title: 'Revisão diária',
            prompt: `${settings.dailyReminderMessage.trim() || 'Hora de revisar seus hábitos de hoje.'} ${summarySuffix}`,
          });
        }
      }
    }
  }

  return due;
}

export function formatReminderSummary(reminders: HabitReminder[] | undefined): string | null {
  if (!reminders) return null;
  const active = sortRemindersByTime(reminders.filter((r) => r.enabled && isValidTimeHHMM(r.time)));
  if (active.length === 0) return null;
  if (active.length <= 2) return active.map((r) => r.time).join(', ');
  return `${active.length} horários`;
}

export function buildCheckinUrl(
  baseAppUrl: string,
  habitId: string,
  prompt?: string,
): string {
  const url = new URL(baseAppUrl);
  url.searchParams.set('checkin', habitId);
  if (prompt?.trim()) {
    url.searchParams.set('prompt', prompt.trim());
  }
  return url.toString();
}
