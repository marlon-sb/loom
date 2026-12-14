/**
 * Pure Web Crypto (RFC 8291 aes128gcm + RFC 8292 VAPID ES256) Web Push sender
 * built specifically for Cloudflare Workers (zero Node.js https/crypto dependencies).
 */

export interface WebPushSubscription {
  endpoint: string;
  keys?: {
    p256dh: string;
    auth: string;
  };
}

export interface VapidConfig {
  subject: string;
  publicKey: string;
  privateKey: string;
}

const textEncoder = new TextEncoder();

export function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
  const cleaned = input.trim().replace(/\s+/g, '');
  const padding = '='.repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const buffer = new ArrayBuffer(total);
  const out = new Uint8Array(buffer);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function hmacSha256(
  keyBytes: Uint8Array<ArrayBuffer>,
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, data);
  return new Uint8Array(sig);
}

async function hkdfExpand(
  prk: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const input = concatBytes(info, Uint8Array.of(1));
  const okm = await hmacSha256(prk, input);
  const outBuf = new ArrayBuffer(length);
  const out = new Uint8Array(outBuf);
  out.set(okm.subarray(0, length));
  return out;
}

export async function buildVapidAuthorizationHeader(
  endpoint: string,
  vapid: VapidConfig,
): Promise<string> {
  const subject = vapid.subject.trim();
  const publicKey = vapid.publicKey.trim();
  const privateKey = vapid.privateKey.trim();

  if (!subject || (!subject.startsWith('mailto:') && !subject.startsWith('https://'))) {
    throw new Error('VAPID_SUBJECT inválido (use mailto:seu-email@exemplo.com).');
  }

  const pubBytes = base64UrlDecode(publicKey);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('VAPID_PUBLIC_KEY inválida (esperado 65 bytes P-256).');
  }
  const privBytes = base64UrlDecode(privateKey);
  if (privBytes.length !== 32) {
    throw new Error('VAPID_PRIVATE_KEY inválida (esperado 32 bytes P-256).');
  }

  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x: base64UrlEncode(pubBytes.subarray(1, 33)),
    y: base64UrlEncode(pubBytes.subarray(33, 65)),
    d: base64UrlEncode(privBytes),
    ext: true,
  };

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );

  const audience = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60;
  const headerB64 = base64UrlEncode(textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claimsB64 = base64UrlEncode(
    textEncoder.encode(JSON.stringify({ aud: audience, exp, sub: subject })),
  );
  const signingInput = `${headerB64}.${claimsB64}`;

  const signatureBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    textEncoder.encode(signingInput),
  );
  const sigB64 = base64UrlEncode(new Uint8Array(signatureBuf));
  const jwt = `${signingInput}.${sigB64}`;

  return `vapid t=${jwt}, k=${publicKey}`;
}

export async function encryptWebPushPayload(
  p256dhB64: string,
  authB64: string,
  payloadText: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublicBytes = base64UrlDecode(p256dhB64);
  const authBytes = base64UrlDecode(authB64);
  if (uaPublicBytes.length !== 65) {
    throw new Error('Subscription p256dh key invalid.');
  }
  if (authBytes.length !== 16) {
    throw new Error('Subscription auth secret invalid.');
  }

  const asKeyPair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  )) as CryptoKeyPair;

  const asPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey },
      asKeyPair.privateKey,
      256,
    ),
  );

  // RFC 8291 §3.3 IKM derivation
  const prkKey = await hmacSha256(authBytes, ecdhSecret);
  const keyInfo = concatBytes(
    textEncoder.encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicRaw,
  );
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  // RFC 8188 §2.2 content encryption key & nonce
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);
  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpand(
    prk,
    concatBytes(textEncoder.encode('Content-Encoding: aes128gcm\0')),
    16,
  );
  const nonce = await hkdfExpand(
    prk,
    concatBytes(textEncoder.encode('Content-Encoding: nonce\0')),
    12,
  );

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, [
    'encrypt',
  ]);
  const plaintext = textEncoder.encode(payloadText);
  // RFC 8188 final record delimiter 0x02
  const padded = concatBytes(plaintext, Uint8Array.of(0x02));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce },
    aesKey,
    padded,
  );
  const ciphertext = new Uint8Array(cipherBuf);

  // RFC 8188 header: salt(16) || rs(4, big-endian 4096) || idlen(1, 65) || keyid(65)
  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096, false);

  return concatBytes(salt, recordSize, Uint8Array.of(asPublicRaw.length), asPublicRaw, ciphertext);
}

export class WebPushHttpError extends Error {
  statusCode: number;
  responseBody: string;

  constructor(statusCode: number, responseBody: string) {
    super(`Push service returned HTTP ${statusCode}: ${responseBody || 'no details'}`);
    this.name = 'WebPushHttpError';
    this.statusCode = statusCode;
    this.responseBody = responseBody;
  }
}

export type WebPushUrgency = 'very-low' | 'low' | 'normal' | 'high';

export async function sendWebPush(
  subscription: WebPushSubscription,
  payload: unknown,
  vapid: VapidConfig,
  ttlSeconds = 86400,
  urgency: WebPushUrgency = 'high',
): Promise<void> {
  const authHeader = await buildVapidAuthorizationHeader(subscription.endpoint, vapid);
  const headers: Record<string, string> = {
    Authorization: authHeader,
    TTL: String(ttlSeconds),
    Urgency: urgency,
  };

  let body: Uint8Array<ArrayBuffer> | undefined;
  if (payload !== undefined && payload !== null) {
    if (!subscription.keys?.p256dh || !subscription.keys?.auth) {
      throw new Error('Subscription keys (p256dh/auth) ausentes.');
    }
    const payloadStr = typeof payload === 'string' ? payload : JSON.stringify(payload);
    body = await encryptWebPushPayload(
      subscription.keys.p256dh,
      subscription.keys.auth,
      payloadStr,
    );
    headers['Content-Encoding'] = 'aes128gcm';
    headers['Content-Type'] = 'application/octet-stream';
  }

  const res = await fetch(subscription.endpoint, {
    method: 'POST',
    headers,
    body,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new WebPushHttpError(res.status, errText.slice(0, 300));
  }
}
