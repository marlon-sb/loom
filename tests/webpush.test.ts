import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  base64UrlDecode,
  base64UrlEncode,
  buildVapidAuthorizationHeader,
  encryptWebPushPayload,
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
});
