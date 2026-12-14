/**
 * Pure schedule-window and device-ID helpers for the Loom Push Worker.
 * Kept free of Cloudflare runtime globals so they can be unit-tested directly in Vitest.
 */

export const DEFAULT_REMINDER_WINDOW_MINUTES = 5;

const DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;

export function sanitizeDeviceId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return DEVICE_ID_RE.test(trimmed) ? trimmed : null;
}

export function parseTimeHHMMToMinutes(timeHHMM: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(timeHHMM.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

export interface ReminderWindowMatch {
  matched: boolean;
  effectiveDateKey: string;
  effectiveWeekday: number;
  minutesLate: number;
}

/**
 * Checks whether a reminder scheduled at `reminderTime` ("HH:MM") falls within
 * `[0, windowMinutes]` minutes behind the current local time `localTimeHHMM`.
 *
 * Handles midnight wrap-around cleanly (e.g. reminder at 23:58, cron tick at 00:02
 * evaluates against yesterday's dateKey and weekday so deduplication stays exact).
 */
export function matchReminderWindow(
  reminderTime: string,
  localDateKey: string,
  localTimeHHMM: string,
  localWeekday: number,
  windowMinutes = DEFAULT_REMINDER_WINDOW_MINUTES,
): ReminderWindowMatch {
  const remMin = parseTimeHHMMToMinutes(reminderTime);
  const nowMin = parseTimeHHMMToMinutes(localTimeHHMM);
  if (remMin === null || nowMin === null) {
    return {
      matched: false,
      effectiveDateKey: localDateKey,
      effectiveWeekday: localWeekday,
      minutesLate: -1,
    };
  }

  const diff = (nowMin - remMin + 1440) % 1440;
  if (diff > windowMinutes) {
    return {
      matched: false,
      effectiveDateKey: localDateKey,
      effectiveWeekday: localWeekday,
      minutesLate: diff,
    };
  }

  // Reminder fired just before midnight and cron ticked just after midnight
  if (nowMin < remMin) {
    return {
      matched: true,
      effectiveDateKey: shiftDateKey(localDateKey, -1),
      effectiveWeekday: (localWeekday + 6) % 7,
      minutesLate: diff,
    };
  }

  return {
    matched: true,
    effectiveDateKey: localDateKey,
    effectiveWeekday: localWeekday,
    minutesLate: diff,
  };
}
