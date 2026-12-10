import { todayKey } from './dates';
import { formatFrequencyLabel } from './format';
import {
  buildCheckinUrl,
  getReminderPrompt,
  isValidTimeHHMM,
  sortRemindersByTime,
} from './reminders';
import type { AppSettings, Habit, HabitFrequency } from './types';

const ICS_WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatIcsLocalDateTime(dateKey: string, timeHHMM: string): string {
  const d = dateKey.replace(/-/g, '');
  const t = `${timeHHMM.replace(':', '')}00`;
  return `${d}T${t}`;
}

function formatIcsUtcStamp(now: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`;
}

function addMinutesToHHMM(timeHHMM: string, deltaMinutes: number): string {
  const [h, m] = timeHHMM.split(':').map(Number);
  const total = Math.min(23 * 60 + 59, (h || 0) * 60 + (m || 0) + deltaMinutes);
  const nh = Math.floor(total / 60);
  const nm = total % 60;
  return `${nh < 10 ? `0${nh}` : nh}:${nm < 10 ? `0${nm}` : nm}`;
}

function buildRRule(frequency: HabitFrequency): string {
  switch (frequency.kind) {
    case 'daily':
    case 'times_per_week':
    case 'times_per_month':
      return 'FREQ=DAILY';
    case 'interval':
      return `FREQ=DAILY;INTERVAL=${Math.max(2, frequency.everyDays)}`;
    case 'weekdays': {
      const days = [...new Set(frequency.days)]
        .filter((d) => d >= 0 && d <= 6)
        .map((d) => ICS_WEEKDAYS[d]);
      if (days.length === 0 || days.length === 7) return 'FREQ=DAILY';
      return `FREQ=WEEKLY;BYDAY=${days.join(',')}`;
    }
  }
}

export interface ExportIcsResult {
  content: string;
  eventCount: number;
}

/**
 * Exports all active habit reminders + global daily reminder as a standards-compliant
 * RFC 5545 .ics calendar file with native VALARM triggers and direct Loom check-in links.
 */
export function exportRemindersIcs(
  habits: Habit[],
  settings: AppSettings,
  appUrl: string,
  referenceDate: string = todayKey(),
  now: Date = new Date(),
): ExportIcsResult {
  const dtStamp = formatIcsUtcStamp(now);
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Loom//Habit Reminders//PT-BR',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Loom — Lembretes de Hábitos',
  ];

  let eventCount = 0;

  for (const habit of habits) {
    if (habit.archived || !habit.reminders || habit.reminders.length === 0) continue;
    const active = sortRemindersByTime(
      habit.reminders.filter((r) => r.enabled && isValidTimeHHMM(r.time)),
    );
    const rrule = buildRRule(habit.frequency);
    const freqLabel = formatFrequencyLabel(habit.frequency);

    for (const rem of active) {
      const prompt = getReminderPrompt(habit, rem);
      const checkinLink = buildCheckinUrl(appUrl, habit.id, prompt);
      const dtStart = formatIcsLocalDateTime(referenceDate, rem.time);
      const dtEnd = formatIcsLocalDateTime(referenceDate, addMinutesToHHMM(rem.time, 10));
      const description = `${prompt}\nFrequência: ${freqLabel}\n\nRegistrar no Loom: ${checkinLink}`;

      lines.push(
        'BEGIN:VEVENT',
        `UID:loom-${habit.id}-${rem.id}@loom.local`,
        `DTSTAMP:${dtStamp}`,
        `DTSTART:${dtStart}`,
        `DTEND:${dtEnd}`,
        `RRULE:${rrule}`,
        `SUMMARY:${escapeIcsText(`Loom · ${habit.name}`)}`,
        `DESCRIPTION:${escapeIcsText(description)}`,
        `URL:${checkinLink}`,
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        `DESCRIPTION:${escapeIcsText(`${habit.name}: ${prompt}`)}`,
        'TRIGGER:PT0M',
        'END:VALARM',
        'END:VEVENT',
      );
      eventCount += 1;
    }
  }

  if (settings.dailyReminderEnabled && isValidTimeHHMM(settings.dailyReminderTime)) {
    const dtStart = formatIcsLocalDateTime(referenceDate, settings.dailyReminderTime);
    const dtEnd = formatIcsLocalDateTime(
      referenceDate,
      addMinutesToHHMM(settings.dailyReminderTime, 10),
    );
    const msg =
      settings.dailyReminderMessage.trim() || 'Hora de revisar seus hábitos de hoje.';
    lines.push(
      'BEGIN:VEVENT',
      `UID:loom-daily-summary@loom.local`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART:${dtStart}`,
      `DTEND:${dtEnd}`,
      'RRULE:FREQ=DAILY',
      `SUMMARY:${escapeIcsText('Loom · Revisão diária de hábitos')}`,
      `DESCRIPTION:${escapeIcsText(`${msg}\n\nAbrir Loom: ${appUrl}`)}`,
      `URL:${appUrl}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(msg)}`,
      'TRIGGER:PT0M',
      'END:VALARM',
      'END:VEVENT',
    );
    eventCount += 1;
  }

  lines.push('END:VCALENDAR');
  return {
    content: `${lines.join('\r\n')}\r\n`,
    eventCount,
  };
}
