import type { HandshakePayload, Identity } from '../types';

const SAFETY_WORDS = [
  'кедр', 'маяк', 'парус', 'иней', 'берег', 'волна', 'север', 'кварц',
  'янтарь', 'сокол', 'ветер', 'ручей', 'атлас', 'гранит', 'остров', 'компас',
  'небо', 'рассвет', 'хвоя', 'прилив', 'шторм', 'камень', 'орбита', 'горизонт',
  'зенит', 'исток', 'кристалл', 'эхо', 'мост', 'тропа', 'лагуна', 'искра',
];

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
}

export function deriveSafetyWords(hashBytes: Uint8Array): string {
  const words = [0, 1, 2, 3].map((idx) => SAFETY_WORDS[hashBytes[idx] % SAFETY_WORDS.length]);
  return words.join(' · ');
}

export function formatFingerprint(hashBytes: Uint8Array): string {
  const hex = bytesToHex(hashBytes.slice(0, 6));
  return `KL-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

async function computeSha256(input: string): Promise<Uint8Array> {
  const data = new TextEncoder().encode(input);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', data);
    return new Uint8Array(digest);
  }
  const fallback = new Uint8Array(32);
  for (let i = 0; i < data.length; i++) {
    fallback[i % 32] = (fallback[i % 32] * 31 + data[i]) & 0xff;
  }
  return fallback;
}

export async function generateIdentity(displayName = 'Мой телефон'): Promise<Identity> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const keyPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    );
    const publicKeyJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
    const privateKeyJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
    const hash = await computeSha256(JSON.stringify({ x: publicKeyJwk.x, y: publicKeyJwk.y }));
    return {
      fingerprint: formatFingerprint(hash),
      safetyWords: deriveSafetyWords(hash),
      displayName,
      publicKeyJwk,
      privateKeyJwk,
      createdAt: Date.now(),
    };
  }

  const randomBytes = new Uint8Array(32);
  crypto.getRandomValues(randomBytes);
  return {
    fingerprint: formatFingerprint(randomBytes),
    safetyWords: deriveSafetyWords(randomBytes),
    displayName,
    publicKeyJwk: { kty: 'EC', crv: 'P-256', x: bytesToHex(randomBytes.slice(0, 16)) },
    privateKeyJwk: { kty: 'EC', crv: 'P-256', d: bytesToHex(randomBytes.slice(16, 32)) },
    createdAt: Date.now(),
  };
}

function uint8ToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUint8(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function encodeHandshakePayload(payload: HandshakePayload): Promise<string> {
  const json = JSON.stringify(payload);
  const rawBytes = new TextEncoder().encode(json);
  const prefix = payload.t === 'offer' ? 'K1Z:' : 'K2Z:';

  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      writer.write(rawBytes);
      writer.close();
      const compressedBuf = await new Response(cs.readable).arrayBuffer();
      return prefix + uint8ToBase64Url(new Uint8Array(compressedBuf));
    } catch {
      // Fallback to raw base64url if CompressionStream fails
    }
  }

  const rawPrefix = payload.t === 'offer' ? 'K1R:' : 'K2R:';
  return rawPrefix + uint8ToBase64Url(rawBytes);
}

export async function decodeHandshakePayload(token: string): Promise<HandshakePayload> {
  const trimmed = token.trim();
  const isCompressed = trimmed.startsWith('K1Z:') || trimmed.startsWith('K2Z:');
  const isRaw = trimmed.startsWith('K1R:') || trimmed.startsWith('K2R:');

  if (!isCompressed && !isRaw) {
    throw new Error('Неверный формат ключа подключения. Нужен QR-код или ключ K1Z/K2Z.');
  }

  const body = trimmed.slice(4);
  const bytes = base64UrlToUint8(body);

  let jsonStr: string;
  if (isCompressed) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Браузер не поддерживает распаковку ключа.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(new Uint8Array(bytes));
    writer.close();
    const decompressedBuf = await new Response(ds.readable).arrayBuffer();
    jsonStr = new TextDecoder().decode(decompressedBuf);
  } else {
    jsonStr = new TextDecoder().decode(bytes);
  }

  const parsed = JSON.parse(jsonStr) as HandshakePayload;
  if (!parsed || parsed.v !== 1 || !parsed.sdp || !parsed.fp) {
    throw new Error('Повреждённые данные ключа подключения.');
  }
  return parsed;
}

export function generateSharedSecretHex(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes).toLowerCase();
}

export async function encodeInvitePayload(payload: {
  v: 1;
  t: 'invite';
  name: string;
  fp: string;
  words: string;
  secret: string;
}): Promise<string> {
  const rawBytes = new TextEncoder().encode(JSON.stringify(payload));
  return 'K3R:' + uint8ToBase64Url(rawBytes);
}

export function decodeInvitePayload(token: string): {
  v: 1;
  t: 'invite';
  name: string;
  fp: string;
  words: string;
  secret: string;
} {
  const trimmed = token.trim();
  if (!trimmed.startsWith('K3R:')) {
    throw new Error('Неверный формат ключа контакта (нужен K3R:...).');
  }
  const bytes = base64UrlToUint8(trimmed.slice(4));
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
    v: 1;
    t: 'invite';
    name: string;
    fp: string;
    words: string;
    secret: string;
  };
  if (!parsed || parsed.v !== 1 || parsed.t !== 'invite' || !parsed.fp || !parsed.secret) {
    throw new Error('Повреждённые данные ключа контакта.');
  }
  return parsed;
}
