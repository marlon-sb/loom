import { todayKey } from './dates';
import { getReminderPrompt, isValidTimeHHMM, sortRemindersByTime } from './reminders';
import type { AppSettings, Habit, HabitStats } from './types';

export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

const PUSH_DEVICE_ID_STORAGE_KEY = 'loom_push_device_id_v1';
const PUSH_META_CACHE_NAME = 'loom-push-meta-v1';
const PUSH_META_FILENAME = '__loom-push-meta.json';
const SYNC_DEDUPE_WINDOW_MS = 5 * 60 * 1000;

interface SwPushMeta {
  deviceId: string;
  workerUrl: string;
  vapidPublicKey: string;
  pushEnabled: boolean;
  lastEndpoint?: string;
  updatedAt: string;
}

let storagePersistRequestedThisSession = false;
let lastSyncedFingerprint: string | null = null;
let lastSyncedAtMs = 0;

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

export async function requestPersistentStorage(): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.persist !== 'function'
  ) {
    return false;
  }
  try {
    if (typeof navigator.storage.persisted === 'function') {
      const already = await navigator.storage.persisted();
      if (already) {
        storagePersistRequestedThisSession = true;
        return true;
      }
    }
    if (storagePersistRequestedThisSession) return false;
    storagePersistRequestedThisSession = true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function isStoragePersisted(): Promise<boolean | null> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.persisted !== 'function'
  ) {
    return null;
  }
  try {
    return await navigator.storage.persisted();
  } catch {
    return null;
  }
}

function getPushMetaUrl(scope?: string): string {
  const base =
    scope ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://localhost/');
  return new URL(PUSH_META_FILENAME, base).toString();
}

async function readPushMetaCache(scope?: string): Promise<SwPushMeta | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(PUSH_META_CACHE_NAME);
    const res = await cache.match(getPushMetaUrl(scope));
    if (!res) return null;
    const parsed = (await res.json()) as Partial<SwPushMeta>;
    if (!parsed || typeof parsed.deviceId !== 'string') return null;
    return {
      deviceId: parsed.deviceId,
      workerUrl: typeof parsed.workerUrl === 'string' ? parsed.workerUrl : '',
      vapidPublicKey: typeof parsed.vapidPublicKey === 'string' ? parsed.vapidPublicKey : '',
      pushEnabled: Boolean(parsed.pushEnabled),
      lastEndpoint: typeof parsed.lastEndpoint === 'string' ? parsed.lastEndpoint : undefined,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function writePushMetaCache(meta: SwPushMeta, scope?: string): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(PUSH_META_CACHE_NAME);
    await cache.put(
      getPushMetaUrl(scope),
      new Response(JSON.stringify(meta), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  } catch {
    // Ignore Cache Storage quota / private mode failures
  }
}

function generateDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export async function getOrCreatePushDeviceId(scope?: string): Promise<string> {
  let existing: string | null = null;
  if (typeof window !== 'undefined') {
    try {
      existing = window.localStorage.getItem(PUSH_DEVICE_ID_STORAGE_KEY);
    } catch {
      existing = null;
    }
  }

  if (existing && /^[A-Za-z0-9_-]{8,80}$/.test(existing)) {
    return existing;
  }

  const cachedMeta = await readPushMetaCache(scope);
  if (cachedMeta?.deviceId && /^[A-Za-z0-9_-]{8,80}$/.test(cachedMeta.deviceId)) {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(PUSH_DEVICE_ID_STORAGE_KEY, cachedMeta.deviceId);
      } catch {
        // Ignore storage write error
      }
    }
    return cachedMeta.deviceId;
  }

  const fresh = generateDeviceId();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PUSH_DEVICE_ID_STORAGE_KEY, fresh);
    } catch {
      // Ignore storage write error
    }
  }
  return fresh;
}

export async function hashEndpointClient(endpoint: string): Promise<string> {
  const bytes = new TextEncoder().encode(endpoint);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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
  const badgeUrl = new URL('notification-badge.png', window.location.href).toString();
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification(options.title, {
          body: options.body,
          icon: iconUrl,
          badge: badgeUrl,
          tag: options.tag,
          renotify: true,
          data: {
            url: options.url,
            habitId: options.habitId,
            prompt: options.prompt,
          },
        } as NotificationOptions);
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

function keysMatch(
  existingKey: ArrayBuffer | null | undefined,
  targetKey: Uint8Array,
): boolean {
  if (!existingKey) return true;
  const existingBytes = new Uint8Array(existingKey);
  if (existingBytes.length !== targetKey.length) return false;
  for (let i = 0; i < existingBytes.length; i++) {
    if (existingBytes[i] !== targetKey[i]) return false;
  }
  return true;
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null | undefined): string {
  if (!buf) return '';
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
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

async function getReadyRegistration(timeoutMs = 8_000): Promise<ServiceWorkerRegistration> {
  if (!('serviceWorker' in navigator)) {
    throw new Error('Service Worker não suportado neste navegador.');
  }
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing?.active) return existing;

  return await new Promise<ServiceWorkerRegistration>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(
        new Error(
          'Service Worker ainda não ficou ativo. Recarregue o app e tente novamente.',
        ),
      );
    }, timeoutMs);
    navigator.serviceWorker.ready
      .then((reg) => {
        window.clearTimeout(timer);
        resolve(reg);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        reject(err);
      });
  });
}

export interface PushSyncSchedulePayload {
  deviceId?: string;
  previousEndpoint?: string;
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
  extras?: { deviceId?: string; previousEndpoint?: string },
): PushSyncSchedulePayload {
  const today = todayKey();
  const timezone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  const appUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://marlon-sb.github.io/loom/';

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
    deviceId: extras?.deviceId,
    previousEndpoint: extras?.previousEndpoint,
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

export interface SubscribePushResult {
  subscription: PushSubscription;
  deviceId: string;
  previousEndpoint?: string;
  vapidPublicKey: string;
}

export async function subscribePushWorker(
  workerUrl: string,
  options?: { forceRefresh?: boolean; skipPermissionPrompt?: boolean },
): Promise<SubscribePushResult> {
  if (!isPushSupported()) {
    throw new Error('Este navegador não suporta Web Push em segundo plano.');
  }
  const base = normalizeWorkerUrl(workerUrl);
  if (!base.startsWith('https://') && !base.startsWith('http://localhost')) {
    throw new Error(
      'Informe uma URL HTTPS válida do seu Worker (ex.: https://loom-push.seuuser.workers.dev).',
    );
  }

  const perm = options?.skipPermissionPrompt
    ? getNotificationPermission()
    : await requestNotificationPermission();
  if (perm !== 'granted') {
    throw new Error('Permissão de notificação não concedida.');
  }

  void requestPersistentStorage();

  const reg = await getReadyRegistration();
  const deviceId = await getOrCreatePushDeviceId(reg.scope);
  const cachedMeta = await readPushMetaCache(reg.scope);

  let publicKey = '';
  try {
    const keyRes = await fetch(`${base}/vapid-public-key`);
    if (!keyRes.ok) {
      throw new Error(
        'Não foi possível conectar ao servidor Push (verifique a URL do Worker).',
      );
    }
    const keyData = (await keyRes.json()) as { publicKey?: string };
    publicKey = (keyData.publicKey || '').trim();
  } catch (err) {
    if (cachedMeta?.workerUrl === base && cachedMeta.vapidPublicKey) {
      publicKey = cachedMeta.vapidPublicKey;
    } else {
      throw err;
    }
  }

  if (!publicKey) {
    throw new Error('Servidor Push não retornou VAPID publicKey.');
  }

  const keyBytes = urlBase64ToUint8Array(publicKey);
  let sub = await reg.pushManager.getSubscription();
  let previousEndpoint: string | undefined = cachedMeta?.lastEndpoint;

  const keyChanged = sub ? !keysMatch(sub.options?.applicationServerKey, keyBytes) : false;
  if (sub && (options?.forceRefresh || keyChanged)) {
    previousEndpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => false);
    sub = null;
  }

  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes,
    });
  }

  lastSyncedFingerprint = null;
  await writePushMetaCache(
    {
      deviceId,
      workerUrl: base,
      vapidPublicKey: publicKey,
      pushEnabled: true,
      lastEndpoint: sub.endpoint,
      updatedAt: new Date().toISOString(),
    },
    reg.scope,
  );

  return {
    subscription: sub,
    deviceId,
    previousEndpoint: previousEndpoint !== sub.endpoint ? previousEndpoint : undefined,
    vapidPublicKey: publicKey,
  };
}

export interface SyncPushResult {
  ok: boolean;
  recovered: boolean;
  skipped?: boolean;
  error?: string;
}

export async function syncPushSchedule(
  workerUrl: string,
  habits: Habit[],
  statsByHabitId: Record<string, HabitStats>,
  settings: AppSettings,
  options?: { force?: boolean; autoRecover?: boolean; previousEndpoint?: string },
): Promise<SyncPushResult> {
  if (!isPushSupported()) return { ok: false, recovered: false };
  const base = normalizeWorkerUrl(workerUrl);
  if (!base) return { ok: false, recovered: false };

  try {
    void requestPersistentStorage();
    const reg = await getReadyRegistration();
    const deviceId = await getOrCreatePushDeviceId(reg.scope);
    const cachedMeta = await readPushMetaCache(reg.scope);

    let sub = await reg.pushManager.getSubscription();
    let recovered = false;
    let previousEndpoint = options?.previousEndpoint ?? cachedMeta?.lastEndpoint;
    let vapidPublicKey = cachedMeta?.vapidPublicKey ?? '';

    if (!sub && options?.autoRecover !== false && getNotificationPermission() === 'granted') {
      const resub = await subscribePushWorker(base, { skipPermissionPrompt: true });
      sub = resub.subscription;
      previousEndpoint = resub.previousEndpoint ?? previousEndpoint;
      vapidPublicKey = resub.vapidPublicKey;
      recovered = true;
    }

    if (!sub) {
      return { ok: false, recovered: false, error: 'Inscrição Web Push ausente.' };
    }

    if (!vapidPublicKey) {
      vapidPublicKey = arrayBufferToBase64Url(sub.options?.applicationServerKey);
    }

    const payload = buildPushSchedulePayload(sub.toJSON(), habits, statsByHabitId, settings, {
      deviceId,
      previousEndpoint: previousEndpoint !== sub.endpoint ? previousEndpoint : undefined,
    });

    const fingerprint = JSON.stringify({
      base,
      deviceId,
      endpoint: sub.endpoint,
      today: payload.today,
      timezone: payload.timezone,
      smartSilenceCompleted: payload.smartSilenceCompleted,
      dailyReminder: payload.dailyReminder,
      habits: payload.habits,
    });

    if (
      !options?.force &&
      !recovered &&
      lastSyncedFingerprint === fingerprint &&
      Date.now() - lastSyncedAtMs < SYNC_DEDUPE_WINDOW_MS
    ) {
      return { ok: true, recovered: false, skipped: true };
    }

    const res = await fetch(`${base}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      return { ok: false, recovered, error: `Worker retornou HTTP ${res.status}.` };
    }

    lastSyncedFingerprint = fingerprint;
    lastSyncedAtMs = Date.now();

    await writePushMetaCache(
      {
        deviceId,
        workerUrl: base,
        vapidPublicKey,
        pushEnabled: true,
        lastEndpoint: sub.endpoint,
        updatedAt: new Date().toISOString(),
      },
      reg.scope,
    );

    return { ok: true, recovered };
  } catch (err) {
    return {
      ok: false,
      recovered: false,
      error: err instanceof Error ? err.message : 'Falha ao sincronizar Web Push.',
    };
  }
}

export interface PushHealthReport {
  supported: boolean;
  permission: BrowserNotificationPermission;
  swRegistered: boolean;
  localSubscribed: boolean;
  deviceId: string;
  endpointHash: string | null;
  storagePersisted: boolean | null;
  workerReachable: boolean;
  workerVersion: number | null;
  workerActive: boolean | null;
  subscriptionGone: boolean;
  endpointMismatch: boolean;
  updatedAt: string | null;
  lastSentAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  reminderCount: number | null;
}

export async function checkPushHealth(workerUrl: string): Promise<PushHealthReport> {
  const supported = isPushSupported();
  const permission = getNotificationPermission();
  const storagePersisted = await isStoragePersisted();
  const base = normalizeWorkerUrl(workerUrl);

  let swRegistered = false;
  let localSubscribed = false;
  let endpointHash: string | null = null;
  let scope: string | undefined;

  if (supported) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        swRegistered = Boolean(reg.active || reg.waiting || reg.installing);
        scope = reg.scope;
        if (reg.pushManager) {
          const sub = await reg.pushManager.getSubscription();
          if (sub?.endpoint) {
            localSubscribed = true;
            endpointHash = await hashEndpointClient(sub.endpoint);
          }
        }
      }
    } catch {
      // Keep safe defaults
    }
  }

  const deviceId = await getOrCreatePushDeviceId(scope);

  const report: PushHealthReport = {
    supported,
    permission,
    swRegistered,
    localSubscribed,
    deviceId,
    endpointHash,
    storagePersisted,
    workerReachable: false,
    workerVersion: null,
    workerActive: null,
    subscriptionGone: false,
    endpointMismatch: false,
    updatedAt: null,
    lastSentAt: null,
    lastError: null,
    lastErrorAt: null,
    reminderCount: null,
  };

  if (!base || (!base.startsWith('https://') && !base.startsWith('http://localhost'))) {
    return report;
  }

  try {
    const params = new URLSearchParams({ deviceId });
    if (endpointHash) params.set('endpointHash', endpointHash);
    const res = await fetch(`${base}/status?${params.toString()}`);
    if (!res.ok) return report;

    report.workerReachable = true;
    const data = (await res.json()) as {
      workerVersion?: number;
      found?: boolean;
      active?: boolean;
      subscriptionGone?: boolean;
      endpointHash?: string | null;
      updatedAt?: string | null;
      lastSentAt?: string | null;
      lastError?: string | null;
      lastErrorAt?: string | null;
      reminderCount?: number;
    };

    if (typeof data.workerVersion === 'number') {
      report.workerVersion = data.workerVersion;
      report.workerActive = Boolean(data.active);
      report.subscriptionGone = Boolean(data.subscriptionGone);
      report.updatedAt = data.updatedAt ?? null;
      report.lastSentAt = data.lastSentAt ?? null;
      report.lastError = data.lastError ?? null;
      report.lastErrorAt = data.lastErrorAt ?? null;
      report.reminderCount = typeof data.reminderCount === 'number' ? data.reminderCount : null;
      if (endpointHash && data.endpointHash && data.endpointHash !== endpointHash) {
        report.endpointMismatch = true;
      }
    }
  } catch {
    // Offline or network issue — keep workerReachable = false
  }

  return report;
}

export async function verifyAndHealPushConnection(
  workerUrl: string,
  habits: Habit[],
  statsByHabitId: Record<string, HabitStats>,
  settings: AppSettings,
): Promise<{ ok: boolean; healed: boolean; health: PushHealthReport }> {
  const base = normalizeWorkerUrl(workerUrl);
  const health = await checkPushHealth(base);

  if (!health.supported || health.permission !== 'granted' || !base) {
    return { ok: false, healed: false, health };
  }

  void requestPersistentStorage();

  // Need brand-new browser PushSubscription if local sub vanished or FCM rejected it (404/410)
  const needsForceRefresh = !health.localSubscribed || health.subscriptionGone;
  // Need re-sync if Worker v3 says this device is missing/inactive or has a different endpoint hash
  const needsResync =
    !needsForceRefresh &&
    health.workerVersion !== null &&
    (health.workerActive === false || health.endpointMismatch);

  if (!needsForceRefresh && !needsResync) {
    return { ok: true, healed: false, health };
  }

  try {
    let previousEndpoint: string | undefined;
    if (needsForceRefresh) {
      const resub = await subscribePushWorker(base, {
        forceRefresh: true,
        skipPermissionPrompt: true,
      });
      previousEndpoint = resub.previousEndpoint;
    }

    const syncRes = await syncPushSchedule(base, habits, statsByHabitId, settings, {
      force: true,
      autoRecover: true,
      previousEndpoint,
    });
    const refreshedHealth = await checkPushHealth(base);
    return { ok: syncRes.ok, healed: syncRes.ok, health: refreshedHealth };
  } catch {
    return { ok: false, healed: false, health };
  }
}

export async function sendTestPushWorker(
  workerUrl: string,
  recoveryContext?: {
    habits: Habit[];
    statsByHabitId: Record<string, HabitStats>;
    settings: AppSettings;
  },
): Promise<{ recovered: boolean }> {
  const base = normalizeWorkerUrl(workerUrl);
  const reg = await getReadyRegistration();
  let sub = await reg.pushManager.getSubscription();
  let recovered = false;

  if (!sub) {
    if (recoveryContext?.settings.pushEnabled && getNotificationPermission() === 'granted') {
      const resub = await subscribePushWorker(base, { skipPermissionPrompt: true });
      sub = resub.subscription;
      recovered = true;
      await syncPushSchedule(
        base,
        recoveryContext.habits,
        recoveryContext.statsByHabitId,
        recoveryContext.settings,
        { force: true, previousEndpoint: resub.previousEndpoint },
      );
    } else {
      throw new Error('Ative o Web Push primeiro.');
    }
  }

  const postTest = async (subscription: PushSubscription) =>
    fetch(`${base}/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: subscription.toJSON(),
        appUrl: `${window.location.origin}${window.location.pathname}`,
      }),
    });

  let res = await postTest(sub);

  if (!res.ok) {
    let detail = '';
    let code = '';
    try {
      const data = (await res.json()) as { error?: string; code?: string };
      if (data?.error) detail = data.error;
      if (data?.code) code = data.code;
    } catch {
      // Ignore JSON parse error
    }

    const isGone =
      res.status === 410 ||
      res.status === 404 ||
      code === 'subscription_gone' ||
      /\bHTTP (404|410)\b/i.test(detail);

    // If the FCM endpoint expired on the push service, renew automatically once and retry!
    if (isGone && getNotificationPermission() === 'granted') {
      const resub = await subscribePushWorker(base, {
        forceRefresh: true,
        skipPermissionPrompt: true,
      });
      recovered = true;
      if (recoveryContext) {
        await syncPushSchedule(
          base,
          recoveryContext.habits,
          recoveryContext.statsByHabitId,
          recoveryContext.settings,
          { force: true, previousEndpoint: resub.previousEndpoint },
        );
      }
      res = await postTest(resub.subscription);
      if (res.ok) {
        return { recovered: true };
      }
      try {
        const retryData = (await res.json()) as { error?: string };
        detail = retryData?.error || detail;
      } catch {
        // Keep previous detail
      }
    }

    throw new Error(
      `Falha ao enviar notificação de teste pelo Worker${detail ? `: ${detail}` : ''}`,
    );
  }

  return { recovered };
}

export async function unsubscribePushWorker(workerUrl: string): Promise<void> {
  if (!isPushSupported()) return;
  const base = normalizeWorkerUrl(workerUrl);
  lastSyncedFingerprint = null;

  let reg: ServiceWorkerRegistration | undefined;
  try {
    reg = await navigator.serviceWorker.getRegistration();
  } catch {
    reg = undefined;
  }

  const deviceId = await getOrCreatePushDeviceId(reg?.scope);
  const sub = reg?.pushManager ? await reg.pushManager.getSubscription() : null;

  // Mark push disabled in Cache Storage first so SW will not auto-resubscribe
  const existingMeta = await readPushMetaCache(reg?.scope);
  await writePushMetaCache(
    {
      deviceId,
      workerUrl: base || existingMeta?.workerUrl || '',
      vapidPublicKey: existingMeta?.vapidPublicKey || '',
      pushEnabled: false,
      lastEndpoint: undefined,
      updatedAt: new Date().toISOString(),
    },
    reg?.scope,
  );

  if (base) {
    try {
      await fetch(`${base}/unsubscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: sub?.endpoint,
          deviceId,
        }),
      });
    } catch {
      // Ignore network errors when unsubscribing locally
    }
  }

  if (sub) {
    await sub.unsubscribe().catch(() => false);
  }
}
