import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildPushSchedulePayload } from '../src/domain/pushClient';
import { DEFAULT_SETTINGS } from '../src/domain/types';
import { matchReminderWindow, sanitizeDeviceId } from '../worker/src/schedule';
import {
  base64UrlDecode,
  base64UrlEncode,
  buildVapidAuthorizationHeader,
  encryptWebPushPayload,
  sendWebPush,
} from '../worker/src/webpush';

/**
 * Independent Node crypto RFC 8291 (aes128gcm) decryptor for CI-safe verification.
 */
function decryptAes128GcmReference(
  body: Uint8Array,
  uaEcdh: crypto.ECDH,
  authSecret: Buffer,
): string {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const recordSize = buf.readUInt32BE(16);
  expect(recordSize).toBe(4096);
  const keyIdLen = buf[20];
  expect(keyIdLen).toBe(65);
  const asPub = buf.subarray(21, 21 + keyIdLen);
  const cipherWithTag = buf.subarray(21 + keyIdLen);

  const sharedSecret = uaEcdh.computeSecret(asPub);
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf8'),
    uaEcdh.getPublicKey(),
    asPub,
  ]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
  );
  const nonce = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );

  const ciphertext = cipherWithTag.subarray(0, cipherWithTag.length - 16);
  const authTag = cipherWithTag.subarray(cipherWithTag.length - 16);
  const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(authTag);
  const padded = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  // Strip trailing 0x00 padding and 0x02 final-record delimiter
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  expect(padded[end]).toBe(2);
  return padded.subarray(0, end).toString('utf8');
}

describe('native Web Crypto RFC 8291 + RFC 8292 Web Push sender', () => {
  it('encrypts aes128gcm payloads decryptable by independent RFC 8291 decryptor', async () => {
    const uaEcdh = crypto.createECDH('prime256v1');
    uaEcdh.generateKeys();
    const authBuf = crypto.randomBytes(16);
    const p256dh = base64UrlEncode(uaEcdh.getPublicKey());
    const auth = base64UrlEncode(authBuf);

    const payloadObj = {
      title: 'Loom · Beber água',
      body: 'Quanto de água você bebeu pela manhã até agora?',
      url: 'https://marlon-sb.github.io/loom/?checkin=demo-agua',
    };
    const payloadStr = JSON.stringify(payloadObj);

    const encrypted = await encryptWebPushPayload(p256dh, auth, payloadStr);
    const decrypted = decryptAes128GcmReference(encrypted, uaEcdh, authBuf);

    expect(JSON.parse(decrypted)).toEqual(payloadObj);
  });

  it('produces cryptographically valid ES256 VAPID Authorization headers (RFC 8292)', async () => {
    const vapidEcdh = crypto.createECDH('prime256v1');
    vapidEcdh.generateKeys();
    const publicKey = base64UrlEncode(vapidEcdh.getPublicKey());
    const privateKey = base64UrlEncode(vapidEcdh.getPrivateKey());

    const header = await buildVapidAuthorizationHeader(
      'https://fcm.googleapis.com/fcm/send/sample-token-123',
      {
        subject: 'mailto:marlon.s.bomfim@gmail.com',
        publicKey,
        privateKey,
      },
    );

    expect(header.startsWith('vapid t=')).toBe(true);
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(match).not.toBeNull();
    const [, jwt, keyParam] = match!;
    expect(keyParam).toBe(publicKey);

    const [hB64, pB64, sigB64] = jwt.split('.');
    const claims = JSON.parse(Buffer.from(base64UrlDecode(pB64)).toString('utf8')) as {
      aud: string;
      sub: string;
      exp: number;
    };
    expect(claims.aud).toBe('https://fcm.googleapis.com');
    expect(claims.sub).toBe('mailto:marlon.s.bomfim@gmail.com');

    // Verify ES256 signature with raw public key via Web Crypto
    const pubKeyObj = await globalThis.crypto.subtle.importKey(
      'raw',
      base64UrlDecode(publicKey),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const isValid = await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKeyObj,
      base64UrlDecode(sigB64),
      new TextEncoder().encode(`${hB64}.${pB64}`),
    );
    expect(isValid).toBe(true);
  });

  it('sends Urgency: high header by default so Android Doze Mode delivers reminders on time', async () => {
    const vapidEcdh = crypto.createECDH('prime256v1');
    vapidEcdh.generateKeys();
    const uaEcdh = crypto.createECDH('prime256v1');
    uaEcdh.generateKeys();
    const authBuf = crypto.randomBytes(16);

    let capturedHeaders: Record<string, string> | undefined;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      return new Response(null, { status: 201 });
    }) as typeof fetch;

    try {
      await sendWebPush(
        {
          endpoint: 'https://fcm.googleapis.com/fcm/send/test-token',
          keys: {
            p256dh: base64UrlEncode(uaEcdh.getPublicKey()),
            auth: base64UrlEncode(authBuf),
          },
        },
        { title: 'Loom', body: 'Hora de beber água' },
        {
          subject: 'mailto:loom@example.com',
          publicKey: base64UrlEncode(vapidEcdh.getPublicKey()),
          privateKey: base64UrlEncode(vapidEcdh.getPrivateKey()),
        },
        3600,
      );
      expect(capturedHeaders?.Urgency).toBe('high');
      expect(capturedHeaders?.TTL).toBe('3600');
      expect(capturedHeaders?.['Content-Encoding']).toBe('aes128gcm');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('Worker reminder catch-up window & deviceId helpers', () => {
  it('matches exact minute and up to 5 minutes late, rejecting early or >5 min late', () => {
    // Exact minute
    expect(matchReminderWindow('09:30', '2026-12-14', '09:30', 1)).toEqual({
      matched: true,
      effectiveDateKey: '2026-12-14',
      effectiveWeekday: 1,
      minutesLate: 0,
    });
    // 3 minutes late (delayed Cloudflare Cron tick)
    expect(matchReminderWindow('09:30', '2026-12-14', '09:33', 1)).toEqual({
      matched: true,
      effectiveDateKey: '2026-12-14',
      effectiveWeekday: 1,
      minutesLate: 3,
    });
    // 5 minutes late (boundary inclusive)
    expect(matchReminderWindow('09:30', '2026-12-14', '09:35', 1).matched).toBe(true);
    // 6 minutes late (outside window)
    expect(matchReminderWindow('09:30', '2026-12-14', '09:36', 1).matched).toBe(false);
    // 1 minute early (must not fire early)
    expect(matchReminderWindow('09:30', '2026-12-14', '09:29', 1).matched).toBe(false);
  });

  it('handles midnight wrap-around by attributing late ticks to previous day and weekday', () => {
    // 2026-12-15 is Tuesday (2); reminder was 23:58 on Monday (1)
    const result = matchReminderWindow('23:58', '2026-12-15', '00:02', 2);
    expect(result).toEqual({
      matched: true,
      effectiveDateKey: '2026-12-14',
      effectiveWeekday: 1,
      minutesLate: 4,
    });

    // Sunday (0) wrapping back to Saturday (6) across month boundary
    const monthWrap = matchReminderWindow('23:59', '2026-03-01', '00:01', 0);
    expect(monthWrap).toEqual({
      matched: true,
      effectiveDateKey: '2026-02-28',
      effectiveWeekday: 6,
      minutesLate: 2,
    });
  });

  it('sanitizes device IDs strictly to prevent malformed KV keys', () => {
    expect(sanitizeDeviceId('4821b450-c4b3-4289-a338-28e07b6a5f0a')).toBe(
      '4821b450-c4b3-4289-a338-28e07b6a5f0a',
    );
    expect(sanitizeDeviceId('short')).toBeNull();
    expect(sanitizeDeviceId('bad:key/with spaces')).toBeNull();
    expect(sanitizeDeviceId(null)).toBeNull();
  });

  it('includes deviceId and previousEndpoint in push schedule payloads', () => {
    const payload = buildPushSchedulePayload(
      { endpoint: 'https://fcm.googleapis.com/fcm/send/new-ep' },
      [],
      {},
      DEFAULT_SETTINGS,
      {
        deviceId: '4821b450-c4b3-4289-a338-28e07b6a5f0a',
        previousEndpoint: 'https://fcm.googleapis.com/fcm/send/old-ep',
      },
    );
    expect(payload.deviceId).toBe('4821b450-c4b3-4289-a338-28e07b6a5f0a');
    expect(payload.previousEndpoint).toBe('https://fcm.googleapis.com/fcm/send/old-ep');
  });
});
