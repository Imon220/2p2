import type { HandshakePayload, Identity } from '../types';

// 256 distinct Russian words (8 bits per word -> 6 words = 48 bits of local verification entropy)
const SAFETY_WORDS = [
  'кедр', 'маяк', 'парус', 'иней', 'берег', 'волна', 'север', 'кварц',
  'янтарь', 'сокол', 'ветер', 'ручей', 'атлас', 'гранит', 'остров', 'компас',
  'небо', 'рассвет', 'хвоя', 'прилив', 'шторм', 'камень', 'орбита', 'горизонт',
  'зенит', 'исток', 'кристалл', 'эхо', 'мост', 'тропа', 'лагуна', 'искра',
  'алмаз', 'арка', 'байкал', 'бархат', 'башня', 'белка', 'беркут', 'бирюза',
  'бобр', 'бор', 'бриз', 'бухта', 'быль', 'валун', 'весна', 'вишня',
  'вихрь', 'влага', 'ворон', 'восход', 'вулкан', 'вьюга', 'гавань', 'галька',
  'гамма', 'гвоздика', 'глина', 'гнездо', 'горн', 'град', 'графит', 'грот',
  'груша', 'далина', 'даль', 'дельта', 'дождь', 'долина', 'дон', 'дуб',
  'дюна', 'ель', 'енот', 'жасмин', 'жемчуг', 'журавль', 'закат', 'залив',
  'замок', 'заря', 'звезда', 'зерно', 'зола', 'зонт', 'ива', 'игла',
  'изумруд', 'ирис', 'калина', 'камыш', 'каньон', 'капля', 'карась', 'карниз',
  'каштан', 'клевер', 'клён', 'клинок', 'ключ', 'ковар', 'ковер', 'комета',
  'конь', 'коралл', 'кора', 'корень', 'коршун', 'костер', 'кратер', 'кремень',
  'крона', 'купол', 'курган', 'куст', 'лавина', 'ладонь', 'лайнер', 'ландыш',
  'ласточка', 'лебедь', 'легенда', 'ледник', 'лес', 'ливень', 'лилия', 'лимон',
  'липа', 'лист', 'лодка', 'лоза', 'лотос', 'луг', 'луна', 'луч',
  'магнолия', 'мачта', 'медуза', 'мел', 'мелодия', 'метель', 'мираж', 'молния',
  'море', 'мох', 'мрамор', 'муссон', 'мята', 'навес', 'нефрит', 'нива',
  'нить', 'нота', 'облако', 'оазис', 'огонь', 'океан', 'ольха', 'опал',
  'орел', 'орех', 'осень', 'осина', 'отлив', 'палитра', 'пальма', 'папоротник',
  'пепел', 'перо', 'персик', 'песок', 'пихта', 'пламя', 'плато', 'плес',
  'плющ', 'победа', 'полет', 'поляна', 'порог', 'поток', 'праздник', 'простор',
  'пруд', 'птица', 'путь', 'радуга', 'равнина', 'ракета', 'река', 'рисунок',
  'родник', 'роза', 'роса', 'роща', 'рубин', 'руда', 'рысь', 'рябина',
  'сакура', 'салют', 'сапфир', 'свеча', 'свод', 'секунда', 'сирень', 'скала',
  'скворец', 'скрипка', 'сланец', 'слива', 'смерч', 'снег', 'сова', 'солнце',
  'соната', 'сосна', 'сплав', 'сталь', 'степь', 'стих', 'стрела', 'струна',
  'сумерки', 'сфера', 'тайга', 'танец', 'тень', 'тишина', 'тополь', 'туман',
  'тундра', 'тюльпан', 'узор', 'уран', 'утес', 'утро', 'факел', 'фиалка',
  'флаг', 'флот', 'форель', 'холм', 'холод', 'хрусталь', 'цветок', 'цикламен',
  'чайка', 'черемха', 'шалфей', 'шелест', 'шишка', 'яблоня', 'ягода', 'якорь',
];

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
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

function ensureSubtleCrypto(): SubtleCrypto {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error(
      'Устройство не поддерживает защищённый Web Crypto API (нужен HTTPS или современный WebView).'
    );
  }
  return crypto.subtle;
}

export function deriveSafetyWords(hashBytes: Uint8Array): string {
  const words = [0, 1, 2, 3, 4, 5].map((idx) => SAFETY_WORDS[hashBytes[idx] % SAFETY_WORDS.length]);
  return words.join(' · ');
}

export function formatFingerprint(hashBytes: Uint8Array): string {
  // 128-bit fingerprint (16 bytes -> 32 hex chars in groups of 4)
  const hex = bytesToHex(hashBytes.slice(0, 16));
  const groups: string[] = [];
  for (let i = 0; i < hex.length; i += 4) {
    groups.push(hex.slice(i, i + 4));
  }
  return `KL-${groups.join('-')}`;
}

export function canonicalPublicKeyJson(jwk: JsonWebKey): string {
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.x || !jwk.y) {
    throw new Error('Некорректный публичный ключ ECDSA P-256.');
  }
  return JSON.stringify({ crv: 'P-256', kty: 'EC', x: jwk.x, y: jwk.y });
}

export function publicKeysMatch(a?: JsonWebKey, b?: JsonWebKey): boolean {
  if (!a || !b) return false;
  return a.kty === b.kty && a.crv === b.crv && a.x === b.x && a.y === b.y;
}

async function computeSha256(input: string): Promise<Uint8Array> {
  const subtle = ensureSubtleCrypto();
  const data = new TextEncoder().encode(input);
  const digest = await subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

export async function computeIdentityFromPublicKey(
  publicKeyJwk: JsonWebKey
): Promise<{ fingerprint: string; safetyWords: string }> {
  const canonical = canonicalPublicKeyJson(publicKeyJwk);
  const hash = await computeSha256(canonical);
  return {
    fingerprint: formatFingerprint(hash),
    safetyWords: deriveSafetyWords(hash),
  };
}

export async function verifyFingerprintMatchesPublicKey(
  publicKeyJwk: JsonWebKey,
  claimedFingerprint: string
): Promise<{ ok: boolean; safetyWords: string }> {
  try {
    const canonical = canonicalPublicKeyJson(publicKeyJwk);
    const hash = await computeSha256(canonical);
    const modernFp = formatFingerprint(hash);
    if (claimedFingerprint === modernFp) {
      return { ok: true, safetyWords: deriveSafetyWords(hash) };
    }
    // Backward compatibility for existing v2.0-v2.2 identities created before 128-bit upgrade
    const legacyHash = await computeSha256(
      JSON.stringify({ x: publicKeyJwk.x, y: publicKeyJwk.y })
    );
    const legacyHex = bytesToHex(legacyHash.slice(0, 6));
    const legacyFp = `KL-${legacyHex.slice(0, 4)}-${legacyHex.slice(4, 8)}-${legacyHex.slice(8, 12)}`;
    if (claimedFingerprint === legacyFp) {
      return { ok: true, safetyWords: deriveSafetyWords(hash) };
    }
    return { ok: false, safetyWords: '' };
  } catch {
    return { ok: false, safetyWords: '' };
  }
}

export async function generateIdentity(displayName = 'Мой телефон'): Promise<Identity> {
  const subtle = ensureSubtleCrypto();
  const keyPair = await subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const publicKeyJwk = await subtle.exportKey('jwk', keyPair.publicKey);
  const privateKeyJwk = await subtle.exportKey('jwk', keyPair.privateKey);
  const { fingerprint, safetyWords } = await computeIdentityFromPublicKey(publicKeyJwk);
  return {
    fingerprint,
    safetyWords,
    displayName,
    publicKeyJwk,
    privateKeyJwk,
    createdAt: Date.now(),
  };
}

export function extractDtlsFingerprint(sdp?: string): string {
  if (!sdp) return '';
  const match = sdp.match(/a=fingerprint:([^\r\n]+)/i);
  return match ? match[1].trim().toLowerCase() : '';
}

export async function signPayload(privateKeyJwk: JsonWebKey, message: string): Promise<string> {
  const subtle = ensureSubtleCrypto();
  const privKey = await subtle.importKey(
    'jwk',
    privateKeyJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const data = new TextEncoder().encode(message);
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privKey, data);
  return uint8ToBase64Url(new Uint8Array(sig));
}

export async function verifyPayloadSignature(
  publicKeyJwk: JsonWebKey,
  message: string,
  sigBase64Url: string
): Promise<boolean> {
  try {
    canonicalPublicKeyJson(publicKeyJwk);
    const subtle = ensureSubtleCrypto();
    const pubKey = await subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: publicKeyJwk.x, y: publicKeyJwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const data = new TextEncoder().encode(message);
    const sig = base64UrlToUint8(sigBase64Url);
    return await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      sig.buffer.slice(sig.byteOffset, sig.byteOffset + sig.byteLength) as ArrayBuffer,
      data
    );
  } catch {
    return false;
  }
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

interface EncryptedBackupEnvelope {
  app: 'klyuch-p2p';
  encrypted: true;
  backupVersion: 2;
  kdf: 'PBKDF2-SHA256';
  iter: number;
  salt: string;
  iv: string;
  data: string;
}

export function isEncryptedBackup(rawJson: string): boolean {
  try {
    const parsed = JSON.parse(rawJson) as Partial<EncryptedBackupEnvelope>;
    return parsed?.app === 'klyuch-p2p' && parsed?.encrypted === true && Boolean(parsed.data);
  } catch {
    return false;
  }
}

async function deriveBackupAesKey(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const subtle = ensureSubtleCrypto();
  const baseKey = await subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptBackupJson(plainJson: string, password: string): Promise<string> {
  const subtle = ensureSubtleCrypto();
  const iter = 150_000;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await deriveBackupAesKey(password, salt, iter);
  const cipher = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode(plainJson)
  );
  const envelope: EncryptedBackupEnvelope = {
    app: 'klyuch-p2p',
    encrypted: true,
    backupVersion: 2,
    kdf: 'PBKDF2-SHA256',
    iter,
    salt: uint8ToBase64Url(salt),
    iv: uint8ToBase64Url(iv),
    data: uint8ToBase64Url(new Uint8Array(cipher)),
  };
  return JSON.stringify(envelope, null, 2);
}

export async function decryptBackupJson(rawJson: string, password: string): Promise<string> {
  if (!password) {
    throw new Error('Введите пароль для расшифровки резервной копии.');
  }
  const subtle = ensureSubtleCrypto();
  const parsed = JSON.parse(rawJson) as Partial<EncryptedBackupEnvelope>;
  if (!parsed.salt || !parsed.iv || !parsed.data || !parsed.iter) {
    throw new Error('Повреждённый файл зашифрованной резервной копии.');
  }
  const salt = base64UrlToUint8(parsed.salt);
  const iv = base64UrlToUint8(parsed.iv);
  const cipherBytes = base64UrlToUint8(parsed.data);
  const aesKey = await deriveBackupAesKey(password, salt, parsed.iter);
  try {
    const plain = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer,
      },
      aesKey,
      cipherBytes.buffer.slice(cipherBytes.byteOffset, cipherBytes.byteOffset + cipherBytes.byteLength) as ArrayBuffer
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error('Неверный пароль или повреждённая резервная копия.');
  }
}
