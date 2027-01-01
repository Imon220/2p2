import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { SimplePool, type SubCloser } from 'nostr-tools/pool';
import type { Event as NostrEvent } from 'nostr-tools/core';
import type { ReplyQuote } from '../types';

export const DEFAULT_NOSTR_RELAYS = [
  'wss://relay.primal.net',
  'wss://relay.damus.io',
  'wss://offchain.pub',
  'wss://nostr.bitcoiner.social',
];

// NIP-01 ephemeral event kind: delivered to online peers without storing permanently on relays
const SIGNAL_EVENT_KIND = 20001;
// NIP-59 gift-wrap kind (stored on relays): used for E2EE offline text messages & acks
const MAILBOX_EVENT_KIND = 1059;
const MAILBOX_LOOKBACK_SEC = 7 * 24 * 60 * 60; // 7 days

export type RelaySignal =
  | { t: 'here'; from: string; name: string; words: string; ts: number; bootId?: string; force?: boolean }
  | { t: 'bye'; from: string; ts: number; bootId?: string }
  | { t: 'offer'; from: string; to: string; sdp: string; ice: string[]; ts: number; restart?: boolean; bootId?: string }
  | { t: 'answer'; from: string; to: string; sdp: string; ice: string[]; ts: number; bootId?: string }
  | { t: 'ice'; from: string; to: string; cand: RTCIceCandidateInit; ts: number }
  | { t: 'msg'; from: string; to: string; id: string; text: string; name: string; words: string; ts: number; replyTo?: ReplyQuote; pub?: JsonWebKey; sig?: string }
  | { t: 'msg-ack'; from: string; to: string; id: string; ts: number };

interface DerivedRoom {
  roomTag: string;
  aesKey: CryptoKey;
}

const roomCache = new Map<string, DerivedRoom>();

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function sha256Bytes(input: string): Promise<Uint8Array> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

async function deriveRoom(relaySecret: string): Promise<DerivedRoom> {
  const cached = roomCache.get(relaySecret);
  if (cached) return cached;

  const tagBytes = await sha256Bytes(`klyuch-v1-room:${relaySecret}`);
  const roomTag = bytesToHex(tagBytes);

  const keyBytes = await sha256Bytes(`klyuch-v1-aes:${relaySecret}`);
  const aesKey = await crypto.subtle.importKey(
    'raw',
    keyBytes.buffer.slice(keyBytes.byteOffset, keyBytes.byteOffset + keyBytes.byteLength) as ArrayBuffer,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );

  const derived = { roomTag, aesKey };
  roomCache.set(relaySecret, derived);
  return derived;
}

async function encryptSignal(aesKey: CryptoKey, payload: RelaySignal): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plain);
  return `${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(cipher))}`;
}

async function decryptSignal(aesKey: CryptoKey, content: string): Promise<RelaySignal | null> {
  try {
    const [ivPart, cipherPart] = content.split('.');
    if (!ivPart || !cipherPart) return null;
    const iv = base64UrlToBytes(ivPart);
    const cipherBytes = base64UrlToBytes(cipherPart);
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer,
      },
      aesKey,
      cipherBytes.buffer.slice(cipherBytes.byteOffset, cipherBytes.byteOffset + cipherBytes.byteLength) as ArrayBuffer
    );
    return JSON.parse(new TextDecoder().decode(plain)) as RelaySignal;
  } catch {
    return null;
  }
}

export function parseRelayList(raw: string): string[] {
  const list = raw
    .split(/[\n,]+/)
    .map((u) => u.trim())
    .filter((u) => u.startsWith('wss://') || u.startsWith('ws://'));
  return list.length > 0 ? list : DEFAULT_NOSTR_RELAYS;
}

export class NostrSignalingClient {
  private pool: SimplePool;
  private sub: SubCloser | null = null;
  private mailboxSub: SubCloser | null = null;
  private sessionPrivKey: Uint8Array;
  private seenEvents = new Set<string>();
  private tagToRoom = new Map<string, { secret: string; aesKey: CryptoKey }>();
  private relays: string[] = DEFAULT_NOSTR_RELAYS;
  private subVersion = 0;

  constructor() {
    this.pool = new SimplePool({ enableReconnect: true, enablePing: true });
    this.sessionPrivKey = generateSecretKey();
  }

  async subscribe(
    relays: string[],
    secrets: string[],
    onSignal: (relaySecret: string, signal: RelaySignal) => void
  ): Promise<void> {
    const version = ++this.subVersion;
    this.unsubscribe();
    this.relays = relays.length > 0 ? relays : DEFAULT_NOSTR_RELAYS;
    this.tagToRoom.clear();

    const uniqueSecrets = Array.from(new Set(secrets.filter(Boolean)));
    if (uniqueSecrets.length === 0) return;

    const tags: string[] = [];
    for (const secret of uniqueSecrets) {
      const derived = await deriveRoom(secret);
      if (version !== this.subVersion) return;
      this.tagToRoom.set(derived.roomTag, { secret, aesKey: derived.aesKey });
      tags.push(derived.roomTag);
    }

    const handleIncomingEvent = async (event: NostrEvent) => {
      if (version !== this.subVersion) return;
      if (this.seenEvents.has(event.id)) return;
      this.seenEvents.add(event.id);
      if (this.seenEvents.size > 600) {
        const first = this.seenEvents.values().next().value;
        if (first) this.seenEvents.delete(first);
      }

      const pTag = event.tags.find((t) => t[0] === 'p')?.[1];
      if (!pTag) return;
      const room = this.tagToRoom.get(pTag);
      if (!room) return;

      const signal = await decryptSignal(room.aesKey, event.content);
      if (!signal || version !== this.subVersion) return;
      onSignal(room.secret, signal);
    };

    const nowSec = Math.floor(Date.now() / 1000);
    // Wide window tolerates mobile clock skew; kind 20001 is ephemeral so relays don't return stale history
    const since = nowSec - 600;
    const mailboxSince = nowSec - MAILBOX_LOOKBACK_SEC;

    this.sub = this.pool.subscribeMany(
      this.relays,
      {
        kinds: [SIGNAL_EVENT_KIND],
        '#p': tags,
        since,
      },
      {
        onevent: handleIncomingEvent,
      }
    );

    // Stored encrypted offline mailbox messages (delivered when peer opens app later)
    this.mailboxSub = this.pool.subscribeMany(
      this.relays,
      {
        kinds: [MAILBOX_EVENT_KIND],
        '#p': tags,
        since: mailboxSince,
      },
      {
        onevent: handleIncomingEvent,
      }
    );
  }

  private async publishEvent(kind: number, relaySecret: string, signal: RelaySignal): Promise<boolean> {
    if (!relaySecret || this.relays.length === 0) return false;
    const derived = await deriveRoom(relaySecret);
    const content = await encryptSignal(derived.aesKey, signal);

    const event = finalizeEvent(
      {
        kind,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['p', derived.roomTag]],
        content,
      },
      this.sessionPrivKey
    );

    this.seenEvents.add(event.id);
    const results = this.pool.publish(this.relays, event);
    try {
      await Promise.any(results);
      return true;
    } catch {
      return false;
    }
  }

  async publish(relaySecret: string, signal: RelaySignal): Promise<void> {
    await this.publishEvent(SIGNAL_EVENT_KIND, relaySecret, signal);
  }

  async publishMailbox(relaySecret: string, signal: RelaySignal): Promise<boolean> {
    return this.publishEvent(MAILBOX_EVENT_KIND, relaySecret, signal);
  }

  publishBestEffort(relaySecret: string, signal: RelaySignal): void {
    if (!relaySecret || this.relays.length === 0) return;
    void this.publish(relaySecret, signal).catch(() => {});
  }

  getConnectedRelayCount(): number {
    let count = 0;
    this.pool.listConnectionStatus().forEach((connected) => {
      if (connected) count += 1;
    });
    return count;
  }

  unsubscribe(): void {
    if (this.sub) {
      try {
        this.sub.close();
      } catch {
        // ignore
      }
      this.sub = null;
    }
    if (this.mailboxSub) {
      try {
        this.mailboxSub.close();
      } catch {
        // ignore
      }
      this.mailboxSub = null;
    }
  }

  destroy(): void {
    this.unsubscribe();
    try {
      this.pool.destroy();
    } catch {
      // ignore
    }
  }
}
