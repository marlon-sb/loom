import { todayKey } from './dates';
import { getReminderPrompt, isValidTimeHHMM, sortRemindersByTime } from './reminders';
import type { AppSettings, Habit, HabitStats } from './types';

export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

export function getNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function showLocalNotification(options: {
  title: string;
  body: string;
  tag: string;
  habitId?: string;
  prompt?: string;
  url: string;
}): Promise<boolean> {
  if (getNotificationPermission() !== 'granted') return false;

  const iconUrl = new URL('pwa-192x192.png', window.location.href).toString();
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification(options.title, {
          body: options.body,
          icon: iconUrl,
          badge: iconUrl,
          tag: options.tag,
          data: {
            url: options.url,
            habitId: options.habitId,
            prompt: options.prompt,
          },
        });
        return true;
      }
    }
    const notif = new Notification(options.title, {
      body: options.body,
      icon: iconUrl,
      tag: options.tag,
    });
    notif.onclick = () => {
      window.focus();
      if (options.habitId) {
        window.dispatchEvent(
          new CustomEvent('loom:open-checkin', {
            detail: { habitId: options.habitId, prompt: options.prompt },
          }),
        );
      }
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const cleaned = base64String.trim().replace(/\s+/g, '');
  if (!cleaned || !/^[A-Za-z0-9\-_]+=*$/.test(cleaned)) {
    throw new Error(
      'A VAPID_PUBLIC_KEY salva no Worker está inválida (contém espaços ou caracteres incorretos). Reenvie os segredos no Wrangler.',
    );
  }
  const padding = '='.repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, '+').replace(/_/g, '/');
  let raw: string;
  try {
    raw = window.atob(base64);
  } catch {
    throw new Error(
      'A VAPID_PUBLIC_KEY salva no Worker não é uma chave VAPID válida. Reenvie VAPID_PUBLIC_KEY no Wrangler.',
    );
  }
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  if (output.length !== 65) {
    throw new Error(
      'A VAPID_PUBLIC_KEY do Worker parece incompleta. Reenvie a Public Key completa gerada pelo web-push.',
    );
  }
  return output;
}

export function normalizeWorkerUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export interface PushSyncSchedulePayload {
  subscription: PushSubscriptionJSON;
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
    type: Habit['type'];
    targetType?: Habit['targetType'];
    frequency: Habit['frequency'];
    todayState: string;
    progressNote?: string;
    reminders: {
      id: string;
      time: string;
      prompt: string;
    }[];
  }[];
}

export function buildPushSchedulePayload(
  subscription: PushSubscriptionJSON,
  habits: Habit[],
  statsByHabitId: Record<string, HabitStats>,
  settings: AppSettings,
): PushSyncSchedulePayload {
  const today = todayKey();
  const timezone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  const appUrl = `${window.location.origin}${window.location.pathname}`;

  const pendingNames: string[] = [];
  const syncHabits: PushSyncSchedulePayload['habits'] = [];

  for (const h of habits) {
    if (h.archived) continue;
    const ev = statsByHabitId[h.id]?.evaluationsByDate[today];
    const todayState = ev?.state ?? 'missed';
    if (todayState !== 'done' && todayState !== 'skipped' && todayState !== 'rest') {
      pendingNames.push(h.name);
    }

    const activeReminders = sortRemindersByTime(
      (h.reminders ?? []).filter((r) => r.enabled && isValidTimeHHMM(r.time)),
    );
    if (activeReminders.length === 0) continue;

    syncHabits.push({
      id: h.id,
      name: h.name,
      type: h.type,
      targetType: h.targetType,
      frequency: h.frequency,
      todayState,
      reminders: activeReminders.map((r) => ({
        id: r.id,
        time: r.time,
        prompt: getReminderPrompt(h, r),
      })),
    });
  }

  return {
    subscription,
    timezone,
    appUrl,
    today,
    smartSilenceCompleted: settings.smartSilenceCompleted,
    dailyReminder: {
      enabled: settings.dailyReminderEnabled,
      time: settings.dailyReminderTime,
      message: settings.dailyReminderMessage,
      pendingCount: pendingNames.length,
      pendingSample: pendingNames.slice(0, 3),
    },
    habits: syncHabits,
  };
}

export async function subscribePushWorker(workerUrl: string): Promise<PushSubscription> {
  if (!isPushSupported()) {
    throw new Error('Este navegador não suporta Web Push em segundo plano.');
  }
  const base = normalizeWorkerUrl(workerUrl);
  if (!base.startsWith('https://') && !base.startsWith('http://localhost')) {
    throw new Error('Informe uma URL HTTPS válida do seu Worker (ex.: https://loom-push.seuuser.workers.dev).');
  }

  const perm = await requestNotificationPermission();
  if (perm !== 'granted') {
    throw new Error('Permissão de notificação não concedida.');
  }

  const keyRes = await fetch(`${base}/vapid-public-key`);
  if (!keyRes.ok) {
    throw new Error('Não foi possível conectar ao servidor Push (verifique a URL do Worker).');
  }
  const { publicKey } = (await keyRes.json()) as { publicKey?: string };
  if (!publicKey) {
    throw new Error('Servidor Push não retornou VAPID publicKey.');
  }

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  return sub;
}

export async function syncPushSchedule(
  workerUrl: string,
  habits: Habit[],
  statsByHabitId: Record<string, HabitStats>,
  settings: AppSettings,
): Promise<boolean> {
  if (!isPushSupported()) return false;
  const base = normalizeWorkerUrl(workerUrl);
  if (!base) return false;

  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return false;

    const payload = buildPushSchedulePayload(sub.toJSON(), habits, statsByHabitId, settings);
    const res = await fetch(`${base}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function sendTestPushWorker(workerUrl: string): Promise<void> {
  const base = normalizeWorkerUrl(workerUrl);
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) {
    throw new Error('Ative o Web Push primeiro.');
  }
  const res = await fetch(`${base}/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subscription: sub.toJSON(),
      appUrl: `${window.location.origin}${window.location.pathname}`,
    }),
  });
  if (!res.ok) {
    let detail = '';
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) detail = `: ${data.error}`;
    } catch {
      // Ignore JSON parse error
    }
    throw new Error(`Falha ao enviar notificação de teste pelo Worker${detail}`);
  }
}

export async function unsubscribePushWorker(workerUrl: string): Promise<void> {
  if (!isPushSupported()) return;
  const base = normalizeWorkerUrl(workerUrl);
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  if (base) {
    try {
      await fetch(`${base}/unsubscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      });
    } catch {
      // Ignore network errors when unsubscribing locally
    }
  }
  await sub.unsubscribe();
}
