import {
  DEFAULT_REMINDER_WINDOW_MINUTES,
  matchReminderWindow,
  sanitizeDeviceId,
} from './schedule';
import {
  sendWebPush,
  WebPushHttpError,
  type VapidConfig,
  type WebPushSubscription,
} from './webpush';

export const WORKER_VERSION = 3;

interface Env {
  LOOM_PUSH_KV: KVNamespace;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string; // e.g. "mailto:voce@exemplo.com"
}

interface StoredSchedule {
  deviceId?: string;
  endpointHash?: string;
  subscription: WebPushSubscription;
  timezone: string;
  appUrl: string;
  today: string;
  smartSilenceCompleted: boolean;
  dailyReminder: {
    enabled: boolean;
    time: string;
    message: string;
    pendingCount: number;
    pendingSample: string[];
  };
  habits: {
    id: string;
    name: string;
    type: 'boolean' | 'numeric';
    targetType?: 'at_least' | 'at_most';
    frequency:
      | { kind: 'daily' }
      | { kind: 'weekdays'; days: number[] }
      | { kind: 'times_per_week'; count: number }
      | { kind: 'interval'; everyDays: number }
      | { kind: 'times_per_month'; count: number };
    todayState: string;
    reminders: {
      id: string;
      time: string;
      prompt: string;
    }[];
  }[];
  updatedAt: string;
  subscriptionGone?: boolean;
  lastSentAt?: string;
  lastError?: string;
  lastErrorAt?: string;
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const DEAD_RECORD_TTL_SECONDS = 60 * 60 * 24 * 14; // 14 days so /status & /resubscribe can recover
const REMINDER_PUSH_TTL_SECONDS = 60 * 60 * 4; // 4 hours
const TEST_PUSH_TTL_SECONDS = 300; // 5 minutes
const DEDUPE_TTL_SECONDS = 60 * 60 * 36; // 36 hours

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

async function hashEndpoint(endpoint: string): Promise<string> {
  const bytes = new TextEncoder().encode(endpoint);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function getLocalParts(now: Date, timeZone: string): {
  dateKey: string;
  timeHHMM: string;
  weekday: number;
} {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      weekday: 'short',
    });
    const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
    const hour = parts.hour === '24' ? '00' : parts.hour;
    const wdMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    return {
      dateKey: `${parts.year}-${parts.month}-${parts.day}`,
      timeHHMM: `${hour}:${parts.minute}`,
      weekday: wdMap[parts.weekday] ?? now.getUTCDay(),
    };
  } catch {
    return {
      dateKey: now.toISOString().slice(0, 10),
      timeHHMM: now.toISOString().slice(11, 16),
      weekday: now.getUTCDay(),
    };
  }
}

function getVapidConfig(env: Env): VapidConfig {
  return {
    subject: (env.VAPID_SUBJECT || 'mailto:loom@example.com').trim(),
    publicKey: (env.VAPID_PUBLIC_KEY || '').trim(),
    privateKey: (env.VAPID_PRIVATE_KEY || '').trim(),
  };
}

function buildDeepLink(appUrl: string, habitId: string, prompt: string): string {
  const url = new URL(appUrl);
  url.searchParams.set('checkin', habitId);
  url.searchParams.set('prompt', prompt);
  return url.toString();
}

function countReminders(schedule: StoredSchedule): number {
  let total = 0;
  for (const h of schedule.habits ?? []) {
    total += h.reminders?.length ?? 0;
  }
  if (schedule.dailyReminder?.enabled) total += 1;
  return total;
}

const SUB_INDEX_KEY = 'sub_index';

async function readSubIndex(kv: KVNamespace): Promise<string[]> {
  const raw = await kv.get(SUB_INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((k): k is string => typeof k === 'string')
      : [];
  } catch {
    return [];
  }
}

async function addToSubIndex(kv: KVNamespace, subKey: string): Promise<void> {
  const keys = await readSubIndex(kv);
  if (!keys.includes(subKey)) {
    keys.push(subKey);
    await kv.put(SUB_INDEX_KEY, JSON.stringify(keys));
  }
}

async function removeFromSubIndex(kv: KVNamespace, subKeysToRemove: string[]): Promise<void> {
  if (subKeysToRemove.length === 0) return;
  const removeSet = new Set(subKeysToRemove);
  const keys = await readSubIndex(kv);
  const next = keys.filter((k) => !removeSet.has(k));
  if (next.length !== keys.length) {
    await kv.put(SUB_INDEX_KEY, JSON.stringify(next));
  }
}

async function readSchedule(kv: KVNamespace, key: string): Promise<StoredSchedule | null> {
  const raw = await kv.get(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredSchedule;
  } catch {
    return null;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      const url = new URL(request.url);

      if (request.method === 'GET' && url.pathname === '/vapid-public-key') {
        return jsonResponse({
          publicKey: (env.VAPID_PUBLIC_KEY || '').trim(),
          workerVersion: WORKER_VERSION,
        });
      }

      if (request.method === 'GET' && url.pathname === '/status') {
        const deviceId = sanitizeDeviceId(url.searchParams.get('deviceId'));
        const endpointHashParam = (url.searchParams.get('endpointHash') || '').trim();
        const safeHash = /^[a-f0-9]{12,64}$/i.test(endpointHashParam) ? endpointHashParam : null;

        let foundKey: string | null = null;
        let record: StoredSchedule | null = null;

        if (deviceId) {
          const devKey = `sub:dev:${deviceId}`;
          record = await readSchedule(env.LOOM_PUSH_KV, devKey);
          if (record) foundKey = devKey;
        }
        if (!record && safeHash) {
          const hashKey = `sub:${safeHash}`;
          record = await readSchedule(env.LOOM_PUSH_KV, hashKey);
          if (record) foundKey = hashKey;
        }

        if (!record || !foundKey) {
          return jsonResponse({
            workerVersion: WORKER_VERSION,
            found: false,
            active: false,
            subscriptionGone: false,
            endpointHash: null,
            updatedAt: null,
            lastSentAt: null,
            lastError: null,
            lastErrorAt: null,
            reminderCount: 0,
          });
        }

        const subKeys = await readSubIndex(env.LOOM_PUSH_KV);
        const inIndex = subKeys.includes(foundKey);
        const endpointHash =
          record.endpointHash ||
          (record.subscription?.endpoint
            ? await hashEndpoint(record.subscription.endpoint)
            : null);

        return jsonResponse({
          workerVersion: WORKER_VERSION,
          found: true,
          active: inIndex && !record.subscriptionGone,
          subscriptionGone: Boolean(record.subscriptionGone),
          endpointHash,
          updatedAt: record.updatedAt || null,
          lastSentAt: record.lastSentAt || null,
          lastError: record.lastError || null,
          lastErrorAt: record.lastErrorAt || null,
          reminderCount: countReminders(record),
        });
      }

      if (request.method === 'POST' && url.pathname === '/sync') {
        const payload = (await request.json()) as StoredSchedule & {
          previousEndpoint?: string;
        };
        if (!payload?.subscription?.endpoint) {
          return jsonResponse({ error: 'Missing subscription endpoint' }, 400);
        }

        const deviceId = sanitizeDeviceId(payload.deviceId);
        const endpointHash = await hashEndpoint(payload.subscription.endpoint);
        const key = deviceId ? `sub:dev:${deviceId}` : `sub:${endpointHash}`;

        const existing = await readSchedule(env.LOOM_PUSH_KV, key);
        const { previousEndpoint, ...cleanPayload } = payload;

        const record: StoredSchedule = {
          ...cleanPayload,
          deviceId: deviceId ?? undefined,
          endpointHash,
          updatedAt: new Date().toISOString(),
          subscriptionGone: false,
          lastSentAt: existing?.lastSentAt,
          lastError: undefined,
          lastErrorAt: undefined,
        };

        await env.LOOM_PUSH_KV.put(key, JSON.stringify(record));
        await addToSubIndex(env.LOOM_PUSH_KV, key);

        // Remove any legacy endpoint-hashed keys for this same device/endpoint so pushes never duplicate
        const obsoleteKeys: string[] = [];
        if (deviceId) {
          obsoleteKeys.push(`sub:${endpointHash}`);
        }
        if (previousEndpoint && previousEndpoint !== payload.subscription.endpoint) {
          const prevHash = await hashEndpoint(previousEndpoint);
          const prevKey = `sub:${prevHash}`;
          if (prevKey !== key) obsoleteKeys.push(prevKey);
        }
        if (obsoleteKeys.length > 0) {
          await Promise.all(obsoleteKeys.map((k) => env.LOOM_PUSH_KV.delete(k)));
          await removeFromSubIndex(env.LOOM_PUSH_KV, obsoleteKeys);
        }

        return jsonResponse({
          ok: true,
          workerVersion: WORKER_VERSION,
          endpointHash,
        });
      }

      if (request.method === 'POST' && url.pathname === '/resubscribe') {
        const body = (await request.json()) as {
          deviceId?: string;
          oldEndpoint?: string;
          subscription?: WebPushSubscription;
        };
        if (!body?.subscription?.endpoint) {
          return jsonResponse({ error: 'Missing subscription endpoint' }, 400);
        }

        const deviceId = sanitizeDeviceId(body.deviceId);
        const newHash = await hashEndpoint(body.subscription.endpoint);
        const targetKey = deviceId ? `sub:dev:${deviceId}` : `sub:${newHash}`;

        let existingKey: string | null = null;
        let existing = await readSchedule(env.LOOM_PUSH_KV, targetKey);
        if (existing) {
          existingKey = targetKey;
        } else if (body.oldEndpoint) {
          const oldKey = `sub:${await hashEndpoint(body.oldEndpoint)}`;
          existing = await readSchedule(env.LOOM_PUSH_KV, oldKey);
          if (existing) existingKey = oldKey;
        }

        if (!existing) {
          return jsonResponse({
            ok: true,
            updated: false,
            workerVersion: WORKER_VERSION,
          });
        }

        const updated: StoredSchedule = {
          ...existing,
          deviceId: deviceId ?? existing.deviceId,
          endpointHash: newHash,
          subscription: body.subscription,
          updatedAt: new Date().toISOString(),
          subscriptionGone: false,
          lastError: undefined,
          lastErrorAt: undefined,
        };

        await env.LOOM_PUSH_KV.put(targetKey, JSON.stringify(updated));
        await addToSubIndex(env.LOOM_PUSH_KV, targetKey);

        if (existingKey && existingKey !== targetKey) {
          await env.LOOM_PUSH_KV.delete(existingKey);
          await removeFromSubIndex(env.LOOM_PUSH_KV, [existingKey]);
        }

        return jsonResponse({
          ok: true,
          updated: true,
          workerVersion: WORKER_VERSION,
          endpointHash: newHash,
        });
      }

      if (request.method === 'POST' && url.pathname === '/unsubscribe') {
        const { endpoint, deviceId: rawDeviceId } = (await request.json()) as {
          endpoint?: string;
          deviceId?: string;
        };
        const keysToDelete: string[] = [];
        const deviceId = sanitizeDeviceId(rawDeviceId);
        if (deviceId) {
          keysToDelete.push(`sub:dev:${deviceId}`);
        }
        if (endpoint) {
          keysToDelete.push(`sub:${await hashEndpoint(endpoint)}`);
        }
        if (keysToDelete.length > 0) {
          await Promise.all(keysToDelete.map((k) => env.LOOM_PUSH_KV.delete(k)));
          await removeFromSubIndex(env.LOOM_PUSH_KV, keysToDelete);
        }
        return jsonResponse({ ok: true, workerVersion: WORKER_VERSION });
      }

      if (request.method === 'POST' && url.pathname === '/test') {
        const { subscription, appUrl } = (await request.json()) as {
          subscription?: WebPushSubscription;
          appUrl?: string;
        };
        if (!subscription?.endpoint) {
          return jsonResponse({ error: 'Missing subscription' }, 400);
        }
        try {
          await sendWebPush(
            subscription,
            {
              title: 'Loom · Teste de notificação',
              body: 'Tudo certo! Seus lembretes em segundo plano estão ativos.',
              tag: 'loom-test',
              url: appUrl || 'https://marlon-sb.github.io/loom/',
            },
            getVapidConfig(env),
            TEST_PUSH_TTL_SECONDS,
            'high',
          );
          return jsonResponse({ ok: true, workerVersion: WORKER_VERSION });
        } catch (err: unknown) {
          if (err instanceof WebPushHttpError) {
            if (err.statusCode === 404 || err.statusCode === 410) {
              return jsonResponse(
                {
                  error: err.message,
                  code: 'subscription_gone',
                  statusCode: err.statusCode,
                },
                410,
              );
            }
            return jsonResponse(
              {
                error: err.message,
                code: 'push_service_error',
                statusCode: err.statusCode,
              },
              502,
            );
          }
          throw err;
        }
      }

      return jsonResponse({
        status: 'Loom Push Worker online',
        workerVersion: WORKER_VERSION,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erro interno no Push Worker.';
      return jsonResponse({ error: message }, 500);
    }
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    const vapid = getVapidConfig(env);
    const now = new Date();
    const subKeys = await readSubIndex(env.LOOM_PUSH_KV);

    for (const subKey of subKeys) {
      const schedule = await readSchedule(env.LOOM_PUSH_KV, subKey);
      if (!schedule) {
        await removeFromSubIndex(env.LOOM_PUSH_KV, [subKey]);
        continue;
      }
      if (schedule.subscriptionGone) {
        await removeFromSubIndex(env.LOOM_PUSH_KV, [subKey]);
        continue;
      }

      const { dateKey, timeHHMM, weekday } = getLocalParts(now, schedule.timezone);
      let recordDirty = false;
      let subscriptionDead = false;

      const sendOrPrune = async (payload: Record<string, unknown>, dedupeKey: string) => {
        if (subscriptionDead) return;
        const alreadySent = await env.LOOM_PUSH_KV.get(dedupeKey);
        if (alreadySent) return;

        try {
          await sendWebPush(
            schedule.subscription,
            payload,
            vapid,
            REMINDER_PUSH_TTL_SECONDS,
            'high',
          );
          await env.LOOM_PUSH_KV.put(dedupeKey, '1', { expirationTtl: DEDUPE_TTL_SECONDS });
          schedule.lastSentAt = now.toISOString();
          schedule.lastError = undefined;
          schedule.lastErrorAt = undefined;
          recordDirty = true;
        } catch (err: unknown) {
          const errMessage =
            err instanceof Error ? err.message.slice(0, 220) : 'Falha desconhecida no envio.';
          schedule.lastError = errMessage;
          schedule.lastErrorAt = now.toISOString();
          recordDirty = true;

          if (
            err instanceof WebPushHttpError &&
            (err.statusCode === 404 || err.statusCode === 410)
          ) {
            subscriptionDead = true;
            schedule.subscriptionGone = true;
            await env.LOOM_PUSH_KV.put(subKey, JSON.stringify(schedule), {
              expirationTtl: DEAD_RECORD_TTL_SECONDS,
            });
            await removeFromSubIndex(env.LOOM_PUSH_KV, [subKey]);
          }
        }
      };

      // 1. Per-habit multi-time reminders (with 5-minute catch-up window + midnight wrap)
      for (const habit of schedule.habits ?? []) {
        if (subscriptionDead) break;

        for (const rem of habit.reminders ?? []) {
          if (subscriptionDead) break;

          const win = matchReminderWindow(
            rem.time,
            dateKey,
            timeHHMM,
            weekday,
            DEFAULT_REMINDER_WINDOW_MINUTES,
          );
          if (!win.matched) continue;

          if (
            habit.frequency.kind === 'weekdays' &&
            !habit.frequency.days.includes(win.effectiveWeekday)
          ) {
            continue;
          }

          const isSyncedForEffectiveDay = schedule.today === win.effectiveDateKey;
          if (isSyncedForEffectiveDay && habit.todayState === 'rest') continue;

          if (schedule.smartSilenceCompleted && isSyncedForEffectiveDay) {
            if (habit.todayState === 'skipped') continue;
            if (habit.type === 'boolean' && habit.todayState === 'done') continue;
            if (
              habit.type === 'numeric' &&
              (habit.targetType ?? 'at_least') === 'at_least' &&
              habit.todayState === 'done'
            ) {
              continue;
            }
          }

          const dedupeKey = `fired:${subKey}:${win.effectiveDateKey}:${habit.id}:${rem.id}`;
          await sendOrPrune(
            {
              title: `Loom · ${habit.name}`,
              body: rem.prompt,
              tag: `loom-${habit.id}-${rem.id}`,
              habitId: habit.id,
              prompt: rem.prompt,
              url: buildDeepLink(schedule.appUrl, habit.id, rem.prompt),
            },
            dedupeKey,
          );
        }
      }

      // 2. Daily global summary reminder (with 5-minute catch-up window + midnight wrap)
      if (!subscriptionDead && schedule.dailyReminder?.enabled) {
        const win = matchReminderWindow(
          schedule.dailyReminder.time,
          dateKey,
          timeHHMM,
          weekday,
          DEFAULT_REMINDER_WINDOW_MINUTES,
        );
        if (win.matched) {
          const isSyncedForEffectiveDay = schedule.today === win.effectiveDateKey;
          const shouldSilence =
            schedule.smartSilenceCompleted &&
            isSyncedForEffectiveDay &&
            schedule.dailyReminder.pendingCount === 0;

          if (!shouldSilence) {
            const body =
              isSyncedForEffectiveDay && schedule.dailyReminder.pendingCount > 0
                ? `${schedule.dailyReminder.message} Faltam ${schedule.dailyReminder.pendingCount} hábito(s) hoje.`
                : schedule.dailyReminder.message;
            const dedupeKey = `fired:${subKey}:${win.effectiveDateKey}:daily`;
            await sendOrPrune(
              {
                title: 'Loom · Revisão diária',
                body,
                tag: 'loom-daily-summary',
                url: schedule.appUrl,
              },
              dedupeKey,
            );
          }
        }
      }

      // Persist updated telemetry only when a push actually fired or errored (saves KV writes)
      if (recordDirty && !subscriptionDead) {
        await env.LOOM_PUSH_KV.put(subKey, JSON.stringify(schedule));
      }
    }
  },
};
