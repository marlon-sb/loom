import {
  sendWebPush,
  WebPushHttpError,
  type VapidConfig,
  type WebPushSubscription,
} from './webpush';

interface Env {
  LOOM_PUSH_KV: KVNamespace;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string; // e.g. "mailto:voce@exemplo.com"
}

interface StoredSchedule {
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
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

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

const SUB_INDEX_KEY = 'sub_index';

async function readSubIndex(kv: KVNamespace): Promise<string[]> {
  const raw = await kv.get(SUB_INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : [];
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

async function removeFromSubIndex(kv: KVNamespace, subKey: string): Promise<void> {
  const keys = await readSubIndex(kv);
  const next = keys.filter((k) => k !== subKey);
  if (next.length !== keys.length) {
    await kv.put(SUB_INDEX_KEY, JSON.stringify(next));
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
        return jsonResponse({ publicKey: (env.VAPID_PUBLIC_KEY || '').trim() });
      }

      if (request.method === 'POST' && url.pathname === '/sync') {
        const payload = (await request.json()) as StoredSchedule;
        if (!payload?.subscription?.endpoint) {
          return jsonResponse({ error: 'Missing subscription endpoint' }, 400);
        }
        const key = `sub:${await hashEndpoint(payload.subscription.endpoint)}`;
        const record: StoredSchedule = {
          ...payload,
          updatedAt: new Date().toISOString(),
        };
        await env.LOOM_PUSH_KV.put(key, JSON.stringify(record));
        await addToSubIndex(env.LOOM_PUSH_KV, key);
        return jsonResponse({ ok: true });
      }

      if (request.method === 'POST' && url.pathname === '/unsubscribe') {
        const { endpoint } = (await request.json()) as { endpoint?: string };
        if (endpoint) {
          const key = `sub:${await hashEndpoint(endpoint)}`;
          await env.LOOM_PUSH_KV.delete(key);
          await removeFromSubIndex(env.LOOM_PUSH_KV, key);
        }
        return jsonResponse({ ok: true });
      }

      if (request.method === 'POST' && url.pathname === '/test') {
        const { subscription, appUrl } = (await request.json()) as {
          subscription?: WebPushSubscription;
          appUrl?: string;
        };
        if (!subscription?.endpoint) {
          return jsonResponse({ error: 'Missing subscription' }, 400);
        }
        await sendWebPush(
          subscription,
          {
            title: 'Loom · Teste de notificação',
            body: 'Tudo certo! Seus lembretes em segundo plano estão ativos.',
            tag: 'loom-test',
            url: appUrl || 'https://marlon-sb.github.io/loom/',
          },
          getVapidConfig(env),
        );
        return jsonResponse({ ok: true });
      }

      return jsonResponse({ status: 'Loom Push Worker online' });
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
      const raw = await env.LOOM_PUSH_KV.get(subKey);
      if (!raw) {
        await removeFromSubIndex(env.LOOM_PUSH_KV, subKey);
        continue;
      }
      let schedule: StoredSchedule;
      try {
        schedule = JSON.parse(raw) as StoredSchedule;
      } catch {
        continue;
      }

      const { dateKey, timeHHMM, weekday } = getLocalParts(now, schedule.timezone);
      const isSyncedToday = schedule.today === dateKey;

      const sendOrPrune = async (payload: Record<string, unknown>, dedupeKey: string) => {
        const alreadySent = await env.LOOM_PUSH_KV.get(dedupeKey);
        if (alreadySent) return;
        try {
          await sendWebPush(schedule.subscription, payload, vapid);
          await env.LOOM_PUSH_KV.put(dedupeKey, '1', { expirationTtl: 60 * 60 * 36 });
        } catch (err: unknown) {
          if (err instanceof WebPushHttpError && (err.statusCode === 404 || err.statusCode === 410)) {
            await env.LOOM_PUSH_KV.delete(subKey);
            await removeFromSubIndex(env.LOOM_PUSH_KV, subKey);
          }
        }
      };

      // 1. Per-habit multi-time reminders
      for (const habit of schedule.habits) {
        if (habit.frequency.kind === 'weekdays' && !habit.frequency.days.includes(weekday)) {
          continue;
        }
        if (isSyncedToday && habit.todayState === 'rest') continue;

        if (schedule.smartSilenceCompleted && isSyncedToday) {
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

        for (const rem of habit.reminders) {
          if (rem.time !== timeHHMM) continue;
          const dedupeKey = `fired:${subKey}:${dateKey}:${habit.id}:${rem.id}`;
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

      // 2. Daily global summary reminder
      if (schedule.dailyReminder?.enabled && schedule.dailyReminder.time === timeHHMM) {
        if (
          schedule.smartSilenceCompleted &&
          isSyncedToday &&
          schedule.dailyReminder.pendingCount === 0
        ) {
          continue;
        }
        const body =
          isSyncedToday && schedule.dailyReminder.pendingCount > 0
            ? `${schedule.dailyReminder.message} Faltam ${schedule.dailyReminder.pendingCount} hábito(s) hoje.`
            : schedule.dailyReminder.message;
        const dedupeKey = `fired:${subKey}:${dateKey}:daily`;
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
  },
};
