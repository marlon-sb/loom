/// <reference lib="webworker" />

import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, StaleWhileRevalidate } from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null } | string>;
};

const PUSH_META_CACHE = 'loom-push-meta-v1';
const PUSH_META_FILENAME = '__loom-push-meta.json';

interface SwPushMeta {
  deviceId: string;
  workerUrl: string;
  vapidPublicKey: string;
  pushEnabled: boolean;
  lastEndpoint?: string;
  updatedAt: string;
}

interface PushPayload {
  title?: string;
  body?: string;
  tag?: string;
  url?: string;
  habitId?: string;
  prompt?: string;
}

interface PushSubscriptionChangeEventLike extends ExtendableEvent {
  readonly oldSubscription?: PushSubscription | null;
  readonly newSubscription?: PushSubscription | null;
}

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com',
  new StaleWhileRevalidate({
    cacheName: 'google-fonts-stylesheets',
  }),
);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'google-fonts-webfonts',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 12,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
    ],
  }),
);

function getPushMetaUrl(): string {
  return new URL(PUSH_META_FILENAME, self.registration.scope).toString();
}

async function readPushMeta(): Promise<SwPushMeta | null> {
  try {
    const cache = await caches.open(PUSH_META_CACHE);
    const res = await cache.match(getPushMetaUrl());
    if (!res) return null;
    const parsed = (await res.json()) as Partial<SwPushMeta>;
    if (!parsed || typeof parsed.workerUrl !== 'string' || typeof parsed.deviceId !== 'string') {
      return null;
    }
    return {
      deviceId: parsed.deviceId,
      workerUrl: parsed.workerUrl,
      vapidPublicKey: typeof parsed.vapidPublicKey === 'string' ? parsed.vapidPublicKey : '',
      pushEnabled: Boolean(parsed.pushEnabled),
      lastEndpoint: typeof parsed.lastEndpoint === 'string' ? parsed.lastEndpoint : undefined,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function writePushMeta(meta: SwPushMeta): Promise<void> {
  try {
    const cache = await caches.open(PUSH_META_CACHE);
    await cache.put(
      getPushMetaUrl(),
      new Response(JSON.stringify(meta), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  } catch {
    // Best effort metadata persistence
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const cleaned = base64String.trim().replace(/\s+/g, '');
  const padding = '='.repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

async function resolveApplicationServerKey(
  meta: SwPushMeta,
  oldSub?: PushSubscription | null,
): Promise<{ keyBytes: Uint8Array<ArrayBuffer> | ArrayBuffer; vapidPublicKey: string } | null> {
  if (oldSub?.options?.applicationServerKey) {
    return {
      keyBytes: oldSub.options.applicationServerKey,
      vapidPublicKey: meta.vapidPublicKey,
    };
  }
  if (meta.vapidPublicKey.trim()) {
    try {
      const bytes = urlBase64ToUint8Array(meta.vapidPublicKey);
      if (bytes.length === 65) {
        return { keyBytes: bytes, vapidPublicKey: meta.vapidPublicKey.trim() };
      }
    } catch {
      // Fall through to Worker fetch
    }
  }
  try {
    const res = await fetch(`${meta.workerUrl.replace(/\/+$/, '')}/vapid-public-key`);
    if (!res.ok) return null;
    const data = (await res.json()) as { publicKey?: string };
    if (!data.publicKey) return null;
    const bytes = urlBase64ToUint8Array(data.publicKey);
    if (bytes.length !== 65) return null;
    return { keyBytes: bytes, vapidPublicKey: data.publicKey.trim() };
  } catch {
    return null;
  }
}

async function healPushSubscriptionInSw(
  oldSub?: PushSubscription | null,
  newSub?: PushSubscription | null,
): Promise<void> {
  const meta = await readPushMeta();
  if (!meta || !meta.pushEnabled || !meta.workerUrl.trim()) return;

  if (typeof self.registration.pushManager?.permissionState === 'function') {
    try {
      const state = await self.registration.pushManager.permissionState({
        userVisibleOnly: true,
      });
      if (state !== 'granted') return;
    } catch {
      // Proceed cautiously if permissionState is unsupported
    }
  }

  let nextSub = newSub ?? (await self.registration.pushManager.getSubscription());
  let vapidPublicKey = meta.vapidPublicKey;

  if (!nextSub) {
    const resolved = await resolveApplicationServerKey(meta, oldSub);
    if (!resolved) return;
    vapidPublicKey = resolved.vapidPublicKey;
    nextSub = await self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: resolved.keyBytes,
    });
  }

  const base = meta.workerUrl.replace(/\/+$/, '');
  const res = await fetch(`${base}/resubscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceId: meta.deviceId,
      oldEndpoint: oldSub?.endpoint ?? meta.lastEndpoint ?? null,
      subscription: nextSub.toJSON(),
    }),
  });

  if (res.ok) {
    await writePushMeta({
      ...meta,
      vapidPublicKey,
      lastEndpoint: nextSub.endpoint,
      updatedAt: new Date().toISOString(),
    });
  }
}

async function reconcilePushOnActivate(): Promise<void> {
  try {
    const meta = await readPushMeta();
    if (!meta || !meta.pushEnabled || !meta.workerUrl.trim()) return;
    const current = await self.registration.pushManager.getSubscription();
    if (!current || (meta.lastEndpoint && current.endpoint !== meta.lastEndpoint)) {
      await healPushSubscriptionInSw(null, current);
    }
  } catch {
    // Never fail SW activation due to offline/network issues
  }
}

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      await reconcilePushOnActivate();
    })(),
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  const changeEvent = event as PushSubscriptionChangeEventLike;
  event.waitUntil(
    healPushSubscriptionInSw(changeEvent.oldSubscription, changeEvent.newSubscription).catch(
      () => undefined,
    ),
  );
});

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      try {
        let payload: PushPayload = {};
        if (event.data) {
          try {
            payload = event.data.json() as PushPayload;
          } catch {
            payload = { body: event.data.text() };
          }
        }

        const title = payload.title || 'Loom — Lembrete de hábito';
        const body = payload.body || 'Hora de registrar seu progresso de hoje.';
        const icon = new URL('pwa-192x192.png', self.registration.scope).toString();
        const badge = new URL('notification-badge.png', self.registration.scope).toString();
        const targetUrl = payload.url || self.registration.scope;

        await self.registration.showNotification(title, {
          body,
          icon,
          badge,
          tag: payload.tag || 'loom-reminder',
          renotify: true,
          data: {
            url: targetUrl,
            habitId: payload.habitId,
            prompt: payload.prompt,
          },
        } as NotificationOptions);
      } catch {
        // Always display a visible notification to comply strictly with Chrome's
        // userVisibleOnly policy and prevent silent-push subscription revocation.
        await self.registration.showNotification('Loom — Lembrete de hábito', {
          body: 'Abra o Loom para registrar seu progresso de hoje.',
          tag: 'loom-reminder-fallback',
          data: { url: self.registration.scope },
        });
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification.data ?? {}) as {
    url?: string;
    habitId?: string;
    prompt?: string;
  };
  const targetUrl = data.url || self.registration.scope;

  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of allClients) {
        if (client.url.startsWith(self.registration.scope)) {
          await client.focus();
          if (data.habitId) {
            client.postMessage({
              type: 'OPEN_CHECKIN',
              habitId: data.habitId,
              prompt: data.prompt,
            });
          }
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })(),
  );
});
