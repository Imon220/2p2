import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActiveCall,
  ChatMessage,
  ConnectionPhase,
  ConnectionStatus,
  Contact,
  HandshakePayload,
  HandshakeStage,
  Identity,
  NetworkMode,
  PeerPresence,
  PeerRouteProfile,
  RelayConfig,
  ReplyQuote,
  TransportType,
  TurnConfig,
} from '../types';
import {
  decodeHandshakePayload,
  decodeInvitePayload,
  encodeHandshakePayload,
  encodeInvitePayload,
  extractDtlsFingerprint,
  generateIdentity,
  generateSharedSecretHex,
  publicKeysMatch,
  signPayload,
  verifyFingerprintMatchesPublicKey,
  verifyPayloadSignature,
} from '../utils/cryptoIdentity';
import {
  DEFAULT_NOSTR_RELAYS,
  NostrSignalingClient,
  parseRelayList,
  type RelaySignal,
} from '../utils/nostrSignaling';
import {
  CHUNK_SIZE_BYTES,
  MAX_FILE_SIZE_BYTES,
  arrayBufferToBase64,
  base64ToUint8Array,
  blobToDataUrl,
} from '../utils/mediaTransfer';
import { showAppNotification } from '../utils/notifications';
import { playMessageChime, startRingtone, stopRingtone } from '../utils/ringtone';

const STORAGE_IDENTITY = 'klyuch_identity_v1';
const STORAGE_CONTACTS = 'klyuch_contacts_v1';
const STORAGE_MESSAGES = 'klyuch_messages_v1';
const STORAGE_NET_MODE = 'klyuch_network_mode_v1';
const STORAGE_TURN = 'klyuch_turn_v1';
const STORAGE_RELAY = 'klyuch_relay_v1';
const STORAGE_ROUTES = 'klyuch_routes_v1';

const DEFAULT_TURN_CONFIG: TurnConfig = {
  enabled: false,
  urls: '',
  username: '',
  credential: '',
};

const DEFAULT_RELAY_CONFIG: RelayConfig = {
  enabled: true,
  relays: DEFAULT_NOSTR_RELAYS.join('\n'),
};

type DataPacket =
  | { type: 'hello'; fp: string; name: string; words: string; bootId?: string; pub?: JsonWebKey; sig?: string }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number }
  | { type: 'msg'; id: string; text: string; ts: number; replyTo?: ReplyQuote }
  | { type: 'ack'; id: string }
  | {
      type: 'file-start';
      id: string;
      kind: 'image' | 'file' | 'audio';
      name: string;
      mime: string;
      size: number;
      totalChunks: number;
      ts: number;
      durationSec?: number;
    }
  | { type: 'file-chunk'; id: string; index: number; data: string }
  | { type: 'file-end'; id: string }
  | { type: 'call-offer'; callId: string; sdp: string; mode: 'audio' | 'video' }
  | { type: 'call-answer'; callId: string; sdp: string }
  | { type: 'call-end'; callId: string; reason?: 'declined' | 'ended' }
  | { type: 'ice'; candidate: RTCIceCandidateInit };

interface IncomingTransfer {
  contactId: string;
  id: string;
  kind: 'image' | 'file' | 'audio';
  name: string;
  mime: string;
  size: number;
  totalChunks: number;
  receivedChunks: number;
  receivedBytes: number;
  chunks: Array<Uint8Array | undefined>;
  ts: number;
  durationSec?: number;
}

interface PeerSession {
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  remoteStream: MediaStream;
  pendingOfferSdp?: string;
  contactId?: string;
  relaySecret?: string;
  pendingIce: RTCIceCandidateInit[];
  pingTimer?: number;
  lastPongAt?: number;
  usedRelayPolicy?: boolean;
  iceRestarted?: boolean;
  peerBootId?: string;
  openedAt?: number;
}

function getIceConfig(
  mode: NetworkMode,
  turnConfig: TurnConfig,
  forceRelay = false
): RTCConfiguration {
  if (mode === 'local-only') {
    return { iceServers: [], iceCandidatePoolSize: 2 };
  }
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:global.stun.twilio.com:3478' },
    { urls: 'stun:stun.services.mozilla.com:3478' },
  ];
  const hasTurn = Boolean(turnConfig.enabled && turnConfig.urls.trim());
  if (hasTurn) {
    const parsedUrls = turnConfig.urls
      .split(/[\n,]+/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (parsedUrls.length > 0) {
      const turnEntry: RTCIceServer = { urls: parsedUrls };
      if (turnConfig.username.trim()) turnEntry.username = turnConfig.username.trim();
      if (turnConfig.credential.trim()) turnEntry.credential = turnConfig.credential.trim();
      iceServers.push(turnEntry);
    }
  }
  return {
    iceServers,
    iceCandidatePoolSize: 6,
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
    iceTransportPolicy: forceRelay && hasTurn ? 'relay' : 'all',
  };
}

async function inspectSelectedRoute(
  pc: RTCPeerConnection
): Promise<{ transport: TransportType; rttMs?: number } | null> {
  try {
    const stats = await pc.getStats();
    let activePair: Record<string, unknown> | null = null;
    const candidates = new Map<string, Record<string, unknown>>();

    stats.forEach((report) => {
      const r = report as unknown as Record<string, unknown>;
      if (r.type === 'local-candidate' || r.type === 'remote-candidate') {
        candidates.set(String(r.id), r);
      } else if (r.type === 'transport' && r.selectedCandidatePairId) {
        const pair = stats.get(String(r.selectedCandidatePairId)) as
          | Record<string, unknown>
          | undefined;
        if (pair) activePair = pair;
      } else if (r.type === 'candidate-pair' && (r.nominated || r.selected) && r.state === 'succeeded') {
        if (!activePair) activePair = r;
      }
    });

    if (!activePair) return null;
    const pair = activePair as Record<string, unknown>;
    const localCand = candidates.get(String(pair.localCandidateId || ''));
    const remoteCand = candidates.get(String(pair.remoteCandidateId || ''));
    const localType = String(localCand?.candidateType || 'unknown');
    const remoteType = String(remoteCand?.candidateType || 'unknown');

    let transport: TransportType = 'unknown';
    if (localType === 'relay' || remoteType === 'relay') transport = 'relay';
    else if (localType === 'prflx' || remoteType === 'prflx') transport = 'prflx';
    else if (localType === 'srflx' || remoteType === 'srflx') transport = 'srflx';
    else if (localType === 'host' && remoteType === 'host') transport = 'host';

    const rttSec = typeof pair.currentRoundTripTime === 'number' ? pair.currentRoundTripTime : undefined;
    const rttMs = rttSec !== undefined ? Math.max(1, Math.round(rttSec * 1000)) : undefined;
    return { transport, rttMs };
  } catch {
    return null;
  }
}

function filterExtraCandidates(sdp: string, candidates: string[]): string[] {
  const seen = new Set<string>();
  const extra: string[] = [];
  for (const raw of candidates) {
    const cleaned = raw.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    // Skip candidates already embedded inside SDP to keep QR codes compact and easier to scan
    const core = cleaned.replace(/^candidate:/, '');
    if (!sdp.includes(core)) {
      extra.push(cleaned);
    }
  }
  return extra;
}

function buildVideoConstraints(facing: 'user' | 'environment'): MediaTrackConstraints {
  return {
    facingMode: { ideal: facing },
    width: { ideal: 1280, max: 1920 },
    height: { ideal: 720, max: 1080 },
    frameRate: { ideal: 30, max: 30 },
  };
}

async function applyHighQualityEncoding(pc: RTCPeerConnection): Promise<void> {
  const senders = pc.getSenders();
  for (const sender of senders) {
    if (!sender.track) continue;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      if (sender.track.kind === 'video') {
        params.encodings[0].maxBitrate = 2_000_000; // 2 Mbps HD video
        params.encodings[0].maxFramerate = 30;
        params.degradationPreference = 'maintain-resolution';
      } else if (sender.track.kind === 'audio') {
        params.encodings[0].maxBitrate = 64_000;
      }
      await sender.setParameters(params);
    } catch {
      // Browser may ignore optional encoding parameters
    }
  }
}

function collectIceCandidates(
  pc: RTCPeerConnection,
  timeoutMs = 2200,
  fastForTrickle = false
): Promise<string[]> {
  return new Promise((resolve) => {
    const candidates: string[] = [];
    let settled = false;
    let fastTimer: number | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (fastTimer !== null) window.clearTimeout(fastTimer);
      pc.removeEventListener('icegatheringstatechange', onState);
      pc.removeEventListener('icecandidate', onCand);
      resolve(candidates);
    };

    const timer = window.setTimeout(finish, timeoutMs);

    const onCand = (ev: RTCPeerConnectionIceEvent) => {
      if (ev.candidate && ev.candidate.candidate) {
        candidates.push(ev.candidate.candidate);
        // For Nostr trickle-ICE, send SDP right after first public candidate instead of blocking
        if (
          fastForTrickle &&
          fastTimer === null &&
          (ev.candidate.candidate.includes('typ srflx') || ev.candidate.candidate.includes('typ relay'))
        ) {
          fastTimer = window.setTimeout(finish, 180);
        }
      } else if (!ev.candidate) {
        finish();
      }
    };

    const onState = () => {
      if (pc.iceGatheringState === 'complete') {
        finish();
      }
    };

    pc.addEventListener('icecandidate', onCand);
    pc.addEventListener('icegatheringstatechange', onState);
    if (pc.iceGatheringState === 'complete') {
      finish();
    }
  });
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function useP2PMessenger() {
  const [identity, setIdentity] = useState<Identity | null>(() => loadJson<Identity | null>(STORAGE_IDENTITY, null));
  const [contacts, setContacts] = useState<Contact[]>(() => loadJson<Contact[]>(STORAGE_CONTACTS, []));
  const [messagesByContact, setMessagesByContact] = useState<Record<string, ChatMessage[]>>(() =>
    loadJson<Record<string, ChatMessage[]>>(STORAGE_MESSAGES, {})
  );
  const [networkMode, setNetworkMode] = useState<NetworkMode>(() =>
    loadJson<NetworkMode>(STORAGE_NET_MODE, 'internet')
  );
  const [turnConfig, setTurnConfig] = useState<TurnConfig>(() =>
    loadJson<TurnConfig>(STORAGE_TURN, DEFAULT_TURN_CONFIG)
  );
  const [relayConfig, setRelayConfig] = useState<RelayConfig>(() => {
    const stored = loadJson<RelayConfig>(STORAGE_RELAY, DEFAULT_RELAY_CONFIG);
    // Upgrade legacy default list containing dead/slow wss://nos.lol automatically
    if (
      stored.relays &&
      stored.relays.includes('wss://nos.lol') &&
      !stored.relays.includes('wss://offchain.pub')
    ) {
      return { ...stored, relays: DEFAULT_NOSTR_RELAYS.join('\n') };
    }
    return stored;
  });
  const [connectedRelayCount, setConnectedRelayCount] = useState<number>(0);
  const [relayEpoch, setRelayEpoch] = useState<number>(0);
  const [connectionStatuses, setConnectionStatuses] = useState<Record<string, ConnectionStatus>>({});
  const [contactPhases, setContactPhases] = useState<Record<string, ConnectionPhase>>({});
  const [lastPeerSeenAt, setLastPeerSeenAt] = useState<Record<string, number>>({});
  const [routeProfiles, setRouteProfiles] = useState<Record<string, PeerRouteProfile>>(() =>
    loadJson<Record<string, PeerRouteProfile>>(STORAGE_ROUTES, {})
  );
  const [presenceNow, setPresenceNow] = useState<number>(() => Date.now());
  const [handshakeStage, setHandshakeStage] = useState<HandshakeStage>('idle');
  const [offerToken, setOfferToken] = useState<string>('');
  const [answerToken, setAnswerToken] = useState<string>('');
  const [inviteToken, setInviteToken] = useState<string>('');
  const [pendingInviteSecret, setPendingInviteSecret] = useState<string>('');
  const [handshakeError, setHandshakeError] = useState<string>('');
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [lastConnectedContactId, setLastConnectedContactId] = useState<string | null>(null);
  const [callError, setCallError] = useState<string>('');

  const sessionsRef = useRef<Map<string, PeerSession>>(new Map());
  const pendingOfferSessionRef = useRef<PeerSession | null>(null);
  const activeCallRef = useRef<ActiveCall | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const identityRef = useRef<Identity | null>(identity);
  const contactsRef = useRef<Contact[]>(contacts);
  const networkModeRef = useRef<NetworkMode>(networkMode);
  const turnConfigRef = useRef<TurnConfig>(turnConfig);
  const relayConfigRef = useRef<RelayConfig>(relayConfig);
  const messagesRef = useRef<Record<string, ChatMessage[]>>(messagesByContact);
  const disconnectTimersRef = useRef<Map<string, number>>(new Map());
  const connectTimersRef = useRef<Map<string, number>>(new Map());
  const handshakeTimerRef = useRef<number | null>(null);
  const switchingCameraRef = useRef(false);
  const incomingTransfersRef = useRef<Map<string, IncomingTransfer>>(new Map());
  const nostrRef = useRef<NostrSignalingClient | null>(null);
  const pendingInviteSecretRef = useRef<string>('');
  const negotiatingPeersRef = useRef<Map<string, number>>(new Map());
  const lastHereReplyRef = useRef<Map<string, number>>(new Map());
  const lastPeerSeenRef = useRef<Map<string, number>>(new Map());
  const routeProfilesRef = useRef<Record<string, PeerRouteProfile>>(routeProfiles);
  const bootIdRef = useRef<string>(
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  );
  const earlyIceRef = useRef<Map<string, Array<{ cand: RTCIceCandidateInit; ts: number }>>>(
    new Map()
  );

  useEffect(() => {
    routeProfilesRef.current = routeProfiles;
    try {
      localStorage.setItem(STORAGE_ROUTES, JSON.stringify(routeProfiles));
    } catch {
      // ignore
    }
  }, [routeProfiles]);

  // Only trigger a presence re-render when a contact actually has active relay presence that may expire
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      let hasExpirableRelay = false;
      lastPeerSeenRef.current.forEach((seenAt) => {
        if (now - seenAt < 26000) {
          hasExpirableRelay = true;
        }
      });
      if (hasExpirableRelay) {
        setPresenceNow(now);
      }
    }, 6000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    messagesRef.current = messagesByContact;
  }, [messagesByContact]);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    identityRef.current = identity;
  }, [identity]);

  useEffect(() => {
    contactsRef.current = contacts;
  }, [contacts]);

  useEffect(() => {
    networkModeRef.current = networkMode;
  }, [networkMode]);

  useEffect(() => {
    turnConfigRef.current = turnConfig;
  }, [turnConfig]);

  useEffect(() => {
    relayConfigRef.current = relayConfig;
  }, [relayConfig]);

  useEffect(() => {
    pendingInviteSecretRef.current = pendingInviteSecret;
  }, [pendingInviteSecret]);

  useEffect(() => {
    if (!identity) {
      generateIdentity('Мой телефон').then((created) => {
        setIdentity(created);
        try {
          localStorage.setItem(STORAGE_IDENTITY, JSON.stringify(created));
        } catch {
          // ignore
        }
      });
    } else {
      try {
        localStorage.setItem(STORAGE_IDENTITY, JSON.stringify(identity));
      } catch {
        // ignore
      }
    }
  }, [identity]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CONTACTS, JSON.stringify(contacts));
    } catch {
      // ignore
    }
  }, [contacts]);

  useEffect(() => {
    // Strip large media data URLs before persisting to avoid localStorage 5MB quota overflow
    try {
      const sanitized: Record<string, ChatMessage[]> = {};
      for (const [cid, list] of Object.entries(messagesByContact)) {
        sanitized[cid] = list.slice(-200).map((m) => {
          if (
            m.mediaDataUrl &&
            (m.mediaDataUrl.length > 180_000 || m.mediaDataUrl.startsWith('blob:'))
          ) {
            const { mediaDataUrl: _drop, ...rest } = m;
            return { ...rest, transferProgress: undefined };
          }
          return { ...m, transferProgress: undefined };
        });
      }
      localStorage.setItem(STORAGE_MESSAGES, JSON.stringify(sanitized));
    } catch {
      // Ignore quota errors gracefully
    }
  }, [messagesByContact]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_NET_MODE, JSON.stringify(networkMode));
    } catch {
      // ignore
    }
  }, [networkMode]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TURN, JSON.stringify(turnConfig));
    } catch {
      // ignore
    }
  }, [turnConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_RELAY, JSON.stringify(relayConfig));
    } catch {
      // ignore
    }
  }, [relayConfig]);

  const upsertContact = useCallback(
    (
      fp: string,
      name: string,
      words: string,
      lastMsg?: string,
      ts?: number,
      incrementUnread = false,
      relaySecret?: string,
      opts?: { allowSecretUpdate?: boolean; publicKeyJwk?: JsonWebKey; verified?: boolean }
    ) => {
      setContacts((prev) => {
        const existing = prev.find((c) => c.id === fp);
        if (existing) {
          const canUpdateSecret = Boolean(
            relaySecret && (!existing.relaySecret || opts?.allowSecretUpdate)
          );
          const nextPubKey =
            existing.publicKeyJwk
              ? existing.publicKeyJwk
              : opts?.publicKeyJwk;
          return prev
            .map((c) =>
              c.id === fp
                ? {
                    ...c,
                    displayName: c.nameLocked ? c.displayName : name || c.displayName,
                    safetyWords:
                      c.verified && !opts?.verified
                        ? c.safetyWords
                        : words || c.safetyWords,
                    publicKeyJwk: nextPubKey,
                    verified: c.verified || opts?.verified || undefined,
                    lastMessage: lastMsg ?? c.lastMessage,
                    lastTimestamp: ts ?? c.lastTimestamp,
                    unreadCount: incrementUnread ? c.unreadCount + 1 : c.unreadCount,
                    relaySecret: canUpdateSecret ? relaySecret : c.relaySecret,
                  }
                : c
            )
            .sort((a, b) => (b.lastTimestamp || b.addedAt) - (a.lastTimestamp || a.addedAt));
        }
        const next: Contact = {
          id: fp,
          fingerprint: fp,
          safetyWords: words,
          displayName: name || fp,
          publicKeyJwk: opts?.publicKeyJwk,
          verified: opts?.verified,
          lastMessage: lastMsg,
          lastTimestamp: ts,
          unreadCount: incrementUnread ? 1 : 0,
          addedAt: Date.now(),
          relaySecret,
        };
        return [next, ...prev];
      });
    },
    []
  );

  const appendMessage = useCallback(
    (contactId: string, msg: ChatMessage, incrementUnread = false) => {
      setMessagesByContact((prev) => {
        const list = prev[contactId] || [];
        if (list.some((m) => m.id === msg.id)) return prev;
        return { ...prev, [contactId]: [...list, msg] };
      });
      setContacts((prev) =>
        prev
          .map((c) =>
            c.id === contactId
              ? {
                  ...c,
                  lastMessage: msg.text,
                  lastTimestamp: msg.timestamp,
                  unreadCount: incrementUnread ? c.unreadCount + 1 : c.unreadCount,
                }
              : c
          )
          .sort((a, b) => (b.lastTimestamp || b.addedAt) - (a.lastTimestamp || a.addedAt))
      );
    },
    []
  );

  const clearHandshakeTimer = useCallback(() => {
    if (handshakeTimerRef.current !== null) {
      window.clearTimeout(handshakeTimerRef.current);
      handshakeTimerRef.current = null;
    }
  }, []);

  const clearDisconnectTimer = useCallback((contactId: string) => {
    const timer = disconnectTimersRef.current.get(contactId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      disconnectTimersRef.current.delete(contactId);
    }
  }, []);

  const clearConnectTimer = useCallback((contactId: string) => {
    const timer = connectTimersRef.current.get(contactId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      connectTimersRef.current.delete(contactId);
    }
  }, []);

  const scheduleConnectTimeout = useCallback(
    (contactId: string, timeoutMs = 14000) => {
      clearConnectTimer(contactId);
      const timer = window.setTimeout(() => {
        connectTimersRef.current.delete(contactId);
        const sess = sessionsRef.current.get(contactId);
        if (sess?.dc?.readyState === 'open') return;
        negotiatingPeersRef.current.delete(contactId);
        const seenAt = lastPeerSeenRef.current.get(contactId) || 0;
        const peerWasOnline = seenAt > 0 && Date.now() - seenAt < 30000;
        setConnectionStatuses((prev) =>
          prev[contactId] === 'connecting' ? { ...prev, [contactId]: 'disconnected' } : prev
        );
        setContactPhases((prev) => {
          if (prev[contactId] === 'connected') return prev;
          return { ...prev, [contactId]: peerWasOnline ? 'ice-failed' : 'searching' };
        });
      }, timeoutMs);
      connectTimersRef.current.set(contactId, timer);
    },
    [clearConnectTimer]
  );

  const recordRouteSuccess = useCallback((contactId: string, pc: RTCPeerConnection) => {
    const capture = async () => {
      const info = await inspectSelectedRoute(pc);
      if (!info) return;
      setRouteProfiles((prev) => {
        const current = prev[contactId] || { successCount: 0, directFailStreak: 0 };
        const isRelay = info.transport === 'relay';
        return {
          ...prev,
          [contactId]: {
            lastTransport: info.transport,
            lastRttMs: info.rttMs ?? current.lastRttMs,
            lastSuccessAt: Date.now(),
            successCount: current.successCount + 1,
            directFailStreak: isRelay ? current.directFailStreak : 0,
            preferredPolicy: isRelay && current.directFailStreak >= 2 ? 'relay' : 'all',
          },
        };
      });
    };
    void capture();
    window.setTimeout(() => {
      if (pc.connectionState === 'connected') void capture();
    }, 1800);
  }, []);

  const recordRouteFailure = useCallback((contactId: string, wasRelayPolicy: boolean) => {
    setRouteProfiles((prev) => {
      const current = prev[contactId] || { successCount: 0, directFailStreak: 0 };
      const nextStreak = wasRelayPolicy ? current.directFailStreak : current.directFailStreak + 1;
      return {
        ...prev,
        [contactId]: {
          ...current,
          directFailStreak: nextStreak,
          preferredPolicy: nextStreak >= 2 ? 'relay' : current.preferredPolicy || 'all',
        },
      };
    });
  }, []);

  const cleanupCallMedia = useCallback((contactId?: string) => {
    stopRingtone();
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    setLocalStream(null);
    setRemoteStream(null);

    if (contactId) {
      const session = sessionsRef.current.get(contactId);
      if (session) {
        session.pc.getSenders().forEach((sender) => {
          if (sender.track) {
            try {
              session.pc.removeTrack(sender);
            } catch {
              // ignore
            }
          }
        });
        session.remoteStream = new MediaStream();
      }
    }
  }, []);

  const finishCallLocally = useCallback(
    (reason: 'declined' | 'ended') => {
      const current = activeCallRef.current;
      if (!current) return;
      cleanupCallMedia(current.contactId);

      const durationSec = current.startedAt
        ? Math.max(1, Math.round((Date.now() - current.startedAt) / 1000))
        : 0;
      const modeLabel = current.mode === 'video' ? 'Видеозвонок' : 'Аудиозвонок';
      const summary =
        reason === 'declined'
          ? `${modeLabel} отклонён`
          : durationSec > 0
            ? `${modeLabel} · ${Math.floor(durationSec / 60)}:${String(durationSec % 60).padStart(2, '0')}`
            : `${modeLabel} завершён`;

      appendMessage(current.contactId, {
        id: `call-${current.callId}`,
        contactId: current.contactId,
        sender: current.direction === 'outgoing' ? 'me' : 'peer',
        text: summary,
        timestamp: Date.now(),
        status: 'delivered',
        kind: 'call-log',
        callDurationSec: durationSec,
        callMode: current.mode,
      });

      setActiveCall(null);
    },
    [appendMessage, cleanupCallMedia]
  );

  const flushPendingMessages = useCallback((contactId: string, dc: RTCDataChannel) => {
    if (dc.readyState !== 'open') return;
    const list = messagesRef.current[contactId] || [];
    const pending = list.filter((m) => m.sender === 'me' && m.kind !== 'call-log' && m.status === 'sending');
    if (pending.length === 0) return;

    const sentIds = new Set<string>();
    pending.forEach((m) => {
      const pkt: DataPacket = {
        type: 'msg',
        id: m.id,
        text: m.text,
        ts: m.timestamp,
        replyTo: m.replyTo,
      };
      try {
        dc.send(JSON.stringify(pkt));
        sentIds.add(m.id);
      } catch {
        // Keep status as 'sending' so message retries on next reconnect
      }
    });

    if (sentIds.size === 0) return;
    setMessagesByContact((prev) => {
      const current = prev[contactId] || [];
      return {
        ...prev,
        [contactId]: current.map((m) => (sentIds.has(m.id) ? { ...m, status: 'sent' } : m)),
      };
    });
  }, []);

  const wireDataChannel = useCallback(
    (session: PeerSession, dc: RTCDataChannel, knownContactId?: string) => {
      session.dc = dc;
      if (knownContactId) {
        session.contactId = knownContactId;
      }

      const stopKeepalive = () => {
        if (session.pingTimer !== undefined) {
          window.clearInterval(session.pingTimer);
          session.pingTimer = undefined;
        }
      };

      const startKeepalive = () => {
        stopKeepalive();
        session.lastPongAt = Date.now();
        session.pingTimer = window.setInterval(() => {
          if (dc.readyState !== 'open') {
            stopKeepalive();
            return;
          }
          // Detect dead/sleeping peer tab promptly after ~22s of silence and free the session
          if (session.contactId && sessionsRef.current.get(session.contactId) !== session) {
            stopKeepalive();
            return;
          }
          if (session.lastPongAt && Date.now() - session.lastPongAt > 22000 && dc.bufferedAmount === 0) {
            stopKeepalive();
            const deadCid = session.contactId;
            if (deadCid && sessionsRef.current.get(deadCid) === session) {
              sessionsRef.current.delete(deadCid);
              lastPeerSeenRef.current.delete(deadCid);
              setLastPeerSeenAt((prev) => {
                const copy = { ...prev };
                delete copy[deadCid];
                return copy;
              });
              setConnectionStatuses((prev) => ({ ...prev, [deadCid]: 'disconnected' }));
              setContactPhases((prev) => ({ ...prev, [deadCid]: 'idle' }));
              if (activeCallRef.current?.contactId === deadCid) {
                finishCallLocally('ended');
              }
              try {
                session.pc.close();
              } catch {
                // ignore
              }
            }
            return;
          }
          try {
            dc.send(JSON.stringify({ type: 'ping', ts: Date.now() } satisfies DataPacket));
          } catch {
            stopKeepalive();
          }
        }, 8000);
      };

      dc.onopen = () => {
        clearHandshakeTimer();
        session.openedAt = Date.now();
        startKeepalive();
        const me = identityRef.current;
        if (me) {
          const localDtls = extractDtlsFingerprint(session.pc.localDescription?.sdp);
          const remoteDtls = extractDtlsFingerprint(session.pc.remoteDescription?.sdp);
          const bootId = bootIdRef.current;
          const payloadStr = `klyuch-hello-v2|${me.fingerprint}|${me.displayName}|${localDtls}|${remoteDtls}|${bootId}`;
          void signPayload(me.privateKeyJwk, payloadStr)
            .catch(() => '')
            .then((sig) => {
              if (dc.readyState !== 'open') return;
              const hello: DataPacket = {
                type: 'hello',
                fp: me.fingerprint,
                name: me.displayName,
                words: me.safetyWords,
                bootId,
                pub: me.publicKeyJwk,
                ...(sig ? { sig } : {}),
              };
              try {
                dc.send(JSON.stringify(hello));
              } catch {
                // ignore
              }
            });
        }
        if (session.contactId) {
          clearDisconnectTimer(session.contactId);
          clearConnectTimer(session.contactId);
          sessionsRef.current.set(session.contactId, session);
          setConnectionStatuses((prev) => ({ ...prev, [session.contactId!]: 'connected' }));
          setContactPhases((prev) => ({ ...prev, [session.contactId!]: 'connected' }));
          setLastPeerSeenAt((prev) => ({ ...prev, [session.contactId!]: Date.now() }));
          lastPeerSeenRef.current.set(session.contactId, Date.now());
          setLastConnectedContactId(session.contactId);
          flushPendingMessages(session.contactId, dc);
          recordRouteSuccess(session.contactId, session.pc);
        }
        setHandshakeStage('idle');
      };

      dc.onclose = () => {
        stopKeepalive();
        if (session.contactId) {
          // Ignore close events from stale/replaced sessions so a live reconnect stays green
          if (sessionsRef.current.get(session.contactId) !== session) return;
          clearDisconnectTimer(session.contactId);
          clearConnectTimer(session.contactId);
          setConnectionStatuses((prev) => ({ ...prev, [session.contactId!]: 'disconnected' }));
          setContactPhases((prev) => ({ ...prev, [session.contactId!]: 'idle' }));
          if (activeCallRef.current?.contactId === session.contactId) {
            finishCallLocally('ended');
          }
        }
      };

      dc.onmessage = async (event) => {
        try {
          const packet = JSON.parse(event.data as string) as DataPacket;

          if (packet.type === 'ping') {
            if (dc.readyState === 'open') {
              dc.send(JSON.stringify({ type: 'pong', ts: packet.ts } satisfies DataPacket));
            }
            return;
          }

          if (packet.type === 'pong') {
            session.lastPongAt = Date.now();
            return;
          }

          if (packet.type === 'hello') {
            // Prevent identity swapping inside an already-bound session
            if (session.contactId && packet.fp !== session.contactId) {
              try {
                session.pc.close();
              } catch {
                // ignore
              }
              return;
            }

            const existingContact = contactsRef.current.find((c) => c.id === packet.fp);
            let verified = false;
            let derivedWords = existingContact?.safetyWords || packet.words;
            let verifiedPubKey: JsonWebKey | undefined;

            if (packet.pub) {
              try {
                const fpCheck = await verifyFingerprintMatchesPublicKey(packet.pub, packet.fp);
                if (!fpCheck.ok) {
                  // Reject forged fingerprint mismatch
                  session.pc.close();
                  return;
                }
                if (
                  existingContact?.publicKeyJwk &&
                  !publicKeysMatch(existingContact.publicKeyJwk, packet.pub)
                ) {
                  // Reject key change / impersonation attempt
                  session.pc.close();
                  return;
                }
                if (packet.sig) {
                  const localDtls = extractDtlsFingerprint(session.pc.localDescription?.sdp);
                  const remoteDtls = extractDtlsFingerprint(session.pc.remoteDescription?.sdp);
                  const signedStr = `klyuch-hello-v2|${packet.fp}|${packet.name}|${remoteDtls}|${localDtls}|${packet.bootId || ''}`;
                  const sigOk = await verifyPayloadSignature(packet.pub, signedStr, packet.sig);
                  if (!sigOk) {
                    session.pc.close();
                    return;
                  }
                  verified = true;
                }
                derivedWords = fpCheck.safetyWords;
                verifiedPubKey = packet.pub;
              } catch {
                session.pc.close();
                return;
              }
            }

            clearHandshakeTimer();
            clearDisconnectTimer(packet.fp);
            clearConnectTimer(packet.fp);
            session.lastPongAt = Date.now();
            session.openedAt = session.openedAt || Date.now();
            if (packet.bootId) session.peerBootId = packet.bootId;
            session.contactId = packet.fp;
            sessionsRef.current.set(packet.fp, session);
            if (pendingOfferSessionRef.current === session) {
              pendingOfferSessionRef.current = null;
            }
            upsertContact(
              packet.fp,
              packet.name,
              derivedWords,
              undefined,
              undefined,
              false,
              undefined,
              { publicKeyJwk: verifiedPubKey, verified }
            );
            setConnectionStatuses((prev) => ({ ...prev, [packet.fp]: 'connected' }));
            setContactPhases((prev) => ({ ...prev, [packet.fp]: 'connected' }));
            setLastPeerSeenAt((prev) => ({ ...prev, [packet.fp]: Date.now() }));
            lastPeerSeenRef.current.set(packet.fp, Date.now());
            setLastConnectedContactId(packet.fp);
            setHandshakeStage('idle');
            flushPendingMessages(packet.fp, dc);
            recordRouteSuccess(packet.fp, session.pc);
            return;
          }

          const cid = session.contactId;
          if (!cid) return;

          if (packet.type === 'msg') {
            playMessageChime();
            const peerName = contactsRef.current.find((c) => c.id === cid)?.displayName || 'Ключ';
            if (document.visibilityState !== 'visible' || !document.hasFocus()) {
              void showAppNotification(peerName, packet.text, `msg-${cid}`);
            }
            appendMessage(
              cid,
              {
                id: packet.id,
                contactId: cid,
                sender: 'peer',
                text: packet.text,
                timestamp: packet.ts,
                status: 'delivered',
                kind: 'text',
                replyTo: packet.replyTo,
              },
              true
            );
            const ack: DataPacket = { type: 'ack', id: packet.id };
            if (dc.readyState === 'open') {
              dc.send(JSON.stringify(ack));
            }
            return;
          }

          if (packet.type === 'file-start') {
            if (
              typeof packet.size !== 'number' ||
              !Number.isFinite(packet.size) ||
              packet.size < 0 ||
              packet.size > MAX_FILE_SIZE_BYTES ||
              typeof packet.totalChunks !== 'number' ||
              !Number.isInteger(packet.totalChunks) ||
              packet.totalChunks < 1
            ) {
              return;
            }
            const maxChunks = Math.min(
              Math.ceil(MAX_FILE_SIZE_BYTES / 4096) + 16,
              Math.ceil(Math.max(1, packet.size) / 1024) + 16
            );
            if (packet.totalChunks > maxChunks || incomingTransfersRef.current.size >= 4) {
              return;
            }
            if (incomingTransfersRef.current.has(packet.id)) {
              return;
            }
            const transfer: IncomingTransfer = {
              contactId: cid,
              id: packet.id,
              kind: packet.kind,
              name: packet.name,
              mime: packet.mime,
              size: packet.size,
              totalChunks: packet.totalChunks,
              receivedChunks: 0,
              receivedBytes: 0,
              chunks: new Array(packet.totalChunks),
              ts: packet.ts,
              durationSec: packet.durationSec,
            };
            incomingTransfersRef.current.set(packet.id, transfer);

            const label =
              packet.kind === 'image'
                ? 'Фото'
                : packet.kind === 'audio'
                  ? 'Голосовое сообщение'
                  : packet.name;

            appendMessage(
              cid,
              {
                id: packet.id,
                contactId: cid,
                sender: 'peer',
                text: label,
                timestamp: packet.ts,
                status: 'sending',
                kind: packet.kind,
                mediaName: packet.name,
                mediaMime: packet.mime,
                mediaSize: packet.size,
                callDurationSec: packet.durationSec,
                transferProgress: 0,
              },
              true
            );
            return;
          }

          if (packet.type === 'file-chunk') {
            session.lastPongAt = Date.now();
            const transfer = incomingTransfersRef.current.get(packet.id);
            if (!transfer || transfer.contactId !== cid) return;
            if (
              !Number.isInteger(packet.index) ||
              packet.index < 0 ||
              packet.index >= transfer.totalChunks ||
              typeof packet.data !== 'string' ||
              packet.data.length > 32_000
            ) {
              return;
            }
            if (transfer.chunks[packet.index] === undefined) {
              const decoded = base64ToUint8Array(packet.data);
              if (
                transfer.receivedBytes + decoded.byteLength > transfer.size + 4096 ||
                transfer.receivedBytes + decoded.byteLength > MAX_FILE_SIZE_BYTES
              ) {
                incomingTransfersRef.current.delete(packet.id);
                return;
              }
              transfer.chunks[packet.index] = decoded;
              transfer.receivedChunks += 1;
              transfer.receivedBytes += decoded.byteLength;
            }
            const pct = Math.min(99, Math.round((transfer.receivedChunks / transfer.totalChunks) * 100));
            if (transfer.receivedChunks === 1 || pct % 10 === 0 || transfer.receivedChunks === transfer.totalChunks) {
              setMessagesByContact((prev) => {
                const list = prev[cid] || [];
                return {
                  ...prev,
                  [cid]: list.map((m) => (m.id === packet.id ? { ...m, transferProgress: pct } : m)),
                };
              });
            }
            return;
          }

          if (packet.type === 'file-end') {
            session.lastPongAt = Date.now();
            const transfer = incomingTransfersRef.current.get(packet.id);
            if (!transfer || transfer.contactId !== cid) return;
            incomingTransfersRef.current.delete(packet.id);

            if (
              transfer.receivedChunks !== transfer.totalChunks ||
              transfer.receivedBytes > transfer.size + 4096 ||
              transfer.receivedBytes > MAX_FILE_SIZE_BYTES
            ) {
              return;
            }

            const parts: BlobPart[] = [];
            for (let i = 0; i < transfer.totalChunks; i++) {
              const arr = transfer.chunks[i];
              if (!arr) return;
              parts.push(arr.buffer.slice(arr.byteOffset, arr.byteOffset + arr.byteLength) as ArrayBuffer);
            }
            const blob = new Blob(parts, { type: transfer.mime || 'application/octet-stream' });
            const mediaUrl = blob.size > 180_000 ? URL.createObjectURL(blob) : await blobToDataUrl(blob);

            playMessageChime();
            setMessagesByContact((prev) => {
              const list = prev[cid] || [];
              return {
                ...prev,
                [cid]: list.map((m) =>
                  m.id === packet.id
                    ? { ...m, mediaDataUrl: mediaUrl, status: 'delivered', transferProgress: 100 }
                    : m
                ),
              };
            });

            if (dc.readyState === 'open') {
              dc.send(JSON.stringify({ type: 'ack', id: packet.id } satisfies DataPacket));
            }
            return;
          }

          if (packet.type === 'ack') {
            setMessagesByContact((prev) => {
              const list = prev[cid] || [];
              return {
                ...prev,
                [cid]: list.map((m) =>
                  m.id === packet.id ? { ...m, status: 'delivered', transferProgress: 100 } : m
                ),
              };
            });
            return;
          }

          if (packet.type === 'ice') {
            await session.pc.addIceCandidate(packet.candidate).catch(() => {});
            return;
          }

          if (packet.type === 'call-offer') {
            if (activeCallRef.current) {
              dc.send(JSON.stringify({ type: 'call-end', callId: packet.callId, reason: 'declined' } satisfies DataPacket));
              return;
            }
            session.pendingOfferSdp = packet.sdp;
            startRingtone();
            const callerName = contactsRef.current.find((c) => c.id === cid)?.displayName || 'Собеседник';
            if (document.visibilityState !== 'visible' || !document.hasFocus()) {
              void showAppNotification(
                packet.mode === 'video' ? `Видеозвонок: ${callerName}` : `Звонок: ${callerName}`,
                'Нажмите, чтобы ответить',
                `call-${packet.callId}`
              );
            }
            setActiveCall({
              callId: packet.callId,
              contactId: cid,
              direction: 'incoming',
              mode: packet.mode,
              status: 'ringing',
              isMuted: false,
              isCameraOff: packet.mode !== 'video',
            });
            return;
          }

          if (packet.type === 'call-answer') {
            const cur = activeCallRef.current;
            if (cur && cur.callId === packet.callId) {
              stopRingtone();
              if (session.pc.signalingState === 'have-local-offer') {
                await session.pc.setRemoteDescription({ type: 'answer', sdp: packet.sdp });
              }
              setActiveCall((prev) =>
                prev && prev.callId === packet.callId
                  ? { ...prev, status: 'active', startedAt: Date.now() }
                  : prev
              );
            }
            return;
          }

          if (packet.type === 'call-end') {
            const cur = activeCallRef.current;
            if (cur && cur.callId === packet.callId) {
              finishCallLocally(packet.reason || 'ended');
            }
          }
        } catch {
          // Ignore malformed packet
        }
      };
    },
    [appendMessage, clearConnectTimer, clearDisconnectTimer, clearHandshakeTimer, finishCallLocally, flushPendingMessages, recordRouteSuccess, upsertContact]
  );

  const wirePeerConnection = useCallback(
    (pc: RTCPeerConnection, knownContactId?: string, relaySecret?: string): PeerSession => {
      const session: PeerSession = {
        pc,
        dc: null,
        remoteStream: new MediaStream(),
        contactId: knownContactId,
        relaySecret,
        pendingIce: [],
      };

      pc.onicecandidate = (ev) => {
        if (!ev.candidate) return;
        if (session.dc && session.dc.readyState === 'open') {
          const pkt: DataPacket = { type: 'ice', candidate: ev.candidate.toJSON() };
          session.dc.send(JSON.stringify(pkt));
        } else if (
          session.relaySecret &&
          session.contactId &&
          identityRef.current &&
          nostrRef.current
        ) {
          nostrRef.current.publish(session.relaySecret, {
            t: 'ice',
            from: identityRef.current.fingerprint,
            to: session.contactId,
            cand: ev.candidate.toJSON(),
            ts: Date.now(),
          });
        }
      };

      pc.ontrack = (ev) => {
        const incomingTrack = ev.track;
        const aliveExisting = session.remoteStream
          .getTracks()
          .filter((t) => t.readyState !== 'ended' && t.id !== incomingTrack.id);
        const nextStream = new MediaStream([...aliveExisting, incomingTrack]);
        session.remoteStream = nextStream;

        const syncStream = () => {
          const live = session.remoteStream.getTracks().filter((t) => t.readyState !== 'ended');
          setRemoteStream(live.length > 0 ? new MediaStream(live) : null);
        };

        incomingTrack.onended = syncStream;
        incomingTrack.onunmute = syncStream;
        setRemoteStream(new MediaStream(nextStream.getTracks()));
      };

      pc.onconnectionstatechange = () => {
        const cid = session.contactId;
        if (!cid) return;
        // Ignore state transitions from stale/replaced PeerConnections
        if (sessionsRef.current.get(cid) !== session) return;
        if (pc.connectionState === 'connected') {
          session.iceRestarted = false;
          clearDisconnectTimer(cid);
          clearConnectTimer(cid);
          setConnectionStatuses((prev) => ({ ...prev, [cid]: 'connected' }));
          setContactPhases((prev) => ({ ...prev, [cid]: 'connected' }));
          recordRouteSuccess(cid, pc);
        } else if (pc.connectionState === 'connecting') {
          setConnectionStatuses((prev) => ({ ...prev, [cid]: 'connecting' }));
          setContactPhases((prev) => ({ ...prev, [cid]: 'handshaking' }));
        } else if (pc.connectionState === 'disconnected') {
          // Try seamless ICE restart on initiator side for Wi-Fi <-> LTE handoff before dropping call
          const me = identityRef.current;
          if (
            !session.iceRestarted &&
            session.relaySecret &&
            me &&
            me.fingerprint > cid &&
            nostrRef.current &&
            pc.signalingState === 'stable'
          ) {
            session.iceRestarted = true;
            void (async () => {
              try {
                const restartOffer = await pc.createOffer({ iceRestart: true });
                await pc.setLocalDescription(restartOffer);
                const rawIce = await collectIceCandidates(pc, 420, true);
                const finalSdp = pc.localDescription?.sdp || restartOffer.sdp || '';
                const ice = filterExtraCandidates(finalSdp, rawIce);
                await nostrRef.current?.publish(session.relaySecret!, {
                  t: 'offer',
                  from: me.fingerprint,
                  to: cid,
                  sdp: finalSdp,
                  ice,
                  ts: Date.now(),
                  restart: true,
                });
              } catch {
                // Fallback disconnect grace timer handles teardown if restart fails
              }
            })();
          }
          // Allow a brief grace period for mobile Wi-Fi/LTE handoff before ending call
          if (!disconnectTimersRef.current.has(cid)) {
            const timer = window.setTimeout(() => {
              disconnectTimersRef.current.delete(cid);
              if (sessionsRef.current.get(cid) !== session) return;
              if (pc.connectionState !== 'connected') {
                setConnectionStatuses((prev) => ({ ...prev, [cid]: 'disconnected' }));
                setContactPhases((prev) => ({ ...prev, [cid]: 'idle' }));
                if (activeCallRef.current?.contactId === cid) {
                  finishCallLocally('ended');
                }
              }
            }, 6500);
            disconnectTimersRef.current.set(cid, timer);
          }
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          clearDisconnectTimer(cid);
          clearConnectTimer(cid);
          negotiatingPeersRef.current.delete(cid);
          const seenAt = lastPeerSeenRef.current.get(cid) || 0;
          const peerWasOnline = seenAt > 0 && Date.now() - seenAt < 30000;
          if (pc.connectionState === 'failed' && peerWasOnline) {
            recordRouteFailure(cid, Boolean(session.usedRelayPolicy));
            // Immediate automatic TURN relay fallback when direct STUN hole-punching fails
            const me = identityRef.current;
            const hasTurn = Boolean(turnConfigRef.current.enabled && turnConfigRef.current.urls.trim());
            if (
              hasTurn &&
              !session.usedRelayPolicy &&
              session.relaySecret &&
              me &&
              me.fingerprint > cid &&
              nostrRef.current
            ) {
              void (async () => {
                try {
                  if (session.pingTimer !== undefined) window.clearInterval(session.pingTimer);
                  pc.close();
                  const relayPc = new RTCPeerConnection(
                    getIceConfig(networkModeRef.current, turnConfigRef.current, true)
                  );
                  const relaySession = wirePeerConnection(relayPc, cid, session.relaySecret);
                  relaySession.usedRelayPolicy = true;
                  sessionsRef.current.set(cid, relaySession);
                  setConnectionStatuses((prev) => ({ ...prev, [cid]: 'connecting' }));
                  setContactPhases((prev) => ({ ...prev, [cid]: 'handshaking' }));
                  scheduleConnectTimeout(cid, 14000);
                  const dc = relayPc.createDataChannel('klyuch', { ordered: true });
                  wireDataChannel(relaySession, dc, cid);
                  const offer = await relayPc.createOffer();
                  await relayPc.setLocalDescription(offer);
                  const rawIce = await collectIceCandidates(relayPc, 550, true);
                  const finalSdp = relayPc.localDescription?.sdp || offer.sdp || '';
                  const ice = filterExtraCandidates(finalSdp, rawIce);
                  await nostrRef.current?.publish(session.relaySecret!, {
                    t: 'offer',
                    from: me.fingerprint,
                    to: cid,
                    sdp: finalSdp,
                    ice,
                    ts: Date.now(),
                  });
                } catch {
                  setConnectionStatuses((prev) => ({ ...prev, [cid]: 'disconnected' }));
                  setContactPhases((prev) => ({ ...prev, [cid]: 'ice-failed' }));
                }
              })();
              return;
            }
          }
          setConnectionStatuses((prev) => ({ ...prev, [cid]: 'disconnected' }));
          setContactPhases((prev) => ({
            ...prev,
            [cid]: pc.connectionState === 'failed' && peerWasOnline ? 'ice-failed' : 'idle',
          }));
          if (activeCallRef.current?.contactId === cid) {
            finishCallLocally('ended');
          }
        }
      };

      return session;
    },
    [clearConnectTimer, clearDisconnectTimer, finishCallLocally, recordRouteFailure, recordRouteSuccess, scheduleConnectTimeout, wireDataChannel]
  );

  const createOfferQR = useCallback(async () => {
    const me = identityRef.current;
    if (!me) return;
    setHandshakeError('');
    setOfferToken('');
    setAnswerToken('');
    setHandshakeStage('generating-offer');

    try {
      if (pendingOfferSessionRef.current) {
        pendingOfferSessionRef.current.pc.close();
        pendingOfferSessionRef.current = null;
      }

      const secret = generateSharedSecretHex();
      const pc = new RTCPeerConnection(getIceConfig(networkMode, turnConfig));
      const session = wirePeerConnection(pc, undefined, secret);
      pendingOfferSessionRef.current = session;

      const dc = pc.createDataChannel('klyuch', { ordered: true });
      wireDataChannel(session, dc);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const rawIce = await collectIceCandidates(pc);
      const finalSdp = pc.localDescription?.sdp || offer.sdp || '';
      const ice = filterExtraCandidates(finalSdp, rawIce);

      const payload: HandshakePayload = {
        v: 1,
        t: 'offer',
        name: me.displayName,
        fp: me.fingerprint,
        words: me.safetyWords,
        sdp: finalSdp,
        ice,
        secret,
      };
      const encoded = await encodeHandshakePayload(payload);
      setOfferToken(encoded);
      setHandshakeStage('offer-ready');
    } catch (err) {
      setHandshakeStage('idle');
      setHandshakeError(err instanceof Error ? err.message : 'Не удалось создать QR-ключ.');
    }
  }, [networkMode, turnConfig, wireDataChannel, wirePeerConnection]);

  const acceptOfferCreateAnswer = useCallback(
    async (rawOfferToken: string) => {
      const me = identityRef.current;
      if (!me) return;
      setHandshakeError('');
      setAnswerToken('');
      setHandshakeStage('generating-answer');

      try {
        const offerData = await decodeHandshakePayload(rawOfferToken);
        if (offerData.t !== 'offer') {
          throw new Error('Этот QR-код является ответом, а не приглашением.');
        }

        const existing = sessionsRef.current.get(offerData.fp);
        if (existing) {
          existing.pc.close();
        }

        const sharedSecret = offerData.secret || generateSharedSecretHex();
        const pc = new RTCPeerConnection(getIceConfig(networkMode, turnConfig));
        const session = wirePeerConnection(pc, offerData.fp, sharedSecret);
        sessionsRef.current.set(offerData.fp, session);
        upsertContact(
          offerData.fp,
          offerData.name,
          offerData.words,
          undefined,
          undefined,
          false,
          sharedSecret,
          { allowSecretUpdate: true }
        );
        setConnectionStatuses((prev) => ({ ...prev, [offerData.fp]: 'connecting' }));

        pc.ondatachannel = (ev) => {
          wireDataChannel(session, ev.channel, offerData.fp);
        };

        await pc.setRemoteDescription({ type: 'offer', sdp: offerData.sdp });
        for (const cand of offerData.ice) {
          await pc.addIceCandidate({ candidate: cand, sdpMid: '0', sdpMLineIndex: 0 }).catch(() => {});
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        const rawIce = await collectIceCandidates(pc);
        const finalSdp = pc.localDescription?.sdp || answer.sdp || '';
        const ice = filterExtraCandidates(finalSdp, rawIce);

        const payload: HandshakePayload = {
          v: 1,
          t: 'answer',
          name: me.displayName,
          fp: me.fingerprint,
          words: me.safetyWords,
          sdp: finalSdp,
          ice,
          secret: sharedSecret,
        };
        const encoded = await encodeHandshakePayload(payload);
        setAnswerToken(encoded);
        setHandshakeStage('answer-ready');
      } catch (err) {
        setHandshakeStage('idle');
        setHandshakeError(err instanceof Error ? err.message : 'Ошибка чтения QR-кода.');
      }
    },
    [networkMode, turnConfig, upsertContact, wireDataChannel, wirePeerConnection]
  );

  const completeWithAnswer = useCallback(
    async (rawAnswerToken: string) => {
      setHandshakeError('');
      setHandshakeStage('connecting');
      try {
        const answerData = await decodeHandshakePayload(rawAnswerToken);
        if (answerData.t !== 'answer') {
          throw new Error('Отсканирован не ответный QR-код (нужен код второго устройства).');
        }

        const session = pendingOfferSessionRef.current;
        if (!session) {
          throw new Error('Сначала создайте QR-приглашение на этом устройстве.');
        }

        const sharedSecret = answerData.secret || session.relaySecret;
        session.contactId = answerData.fp;
        session.relaySecret = sharedSecret;
        sessionsRef.current.set(answerData.fp, session);
        upsertContact(
          answerData.fp,
          answerData.name,
          answerData.words,
          undefined,
          undefined,
          false,
          sharedSecret,
          { allowSecretUpdate: true }
        );
        setConnectionStatuses((prev) => ({ ...prev, [answerData.fp]: 'connecting' }));

        await session.pc.setRemoteDescription({ type: 'answer', sdp: answerData.sdp });
        for (const cand of answerData.ice) {
          await session.pc.addIceCandidate({ candidate: cand, sdpMid: '0', sdpMLineIndex: 0 }).catch(() => {});
        }

        clearHandshakeTimer();
        handshakeTimerRef.current = window.setTimeout(() => {
          handshakeTimerRef.current = null;
          if (session.dc?.readyState !== 'open') {
            setHandshakeStage('offer-ready');
            setHandshakeError(
              'Не удалось установить прямое соединение за 15 секунд (возможен строгий NAT оператора). Попробуйте одну Wi-Fi сеть или создайте новый QR.'
            );
          }
        }, 15000);
      } catch (err) {
        clearHandshakeTimer();
        setHandshakeStage('offer-ready');
        setHandshakeError(err instanceof Error ? err.message : 'Не удалось применить ответный ключ.');
      }
    },
    [clearHandshakeTimer, upsertContact]
  );

  const createInviteQR = useCallback(async () => {
    const me = identityRef.current;
    if (!me) return;
    setHandshakeError('');
    setInviteToken('');
    try {
      const secret = generateSharedSecretHex();
      const encoded = await encodeInvitePayload({
        v: 1,
        t: 'invite',
        name: me.displayName,
        fp: me.fingerprint,
        words: me.safetyWords,
        secret,
      });
      setPendingInviteSecret(secret);
      setInviteToken(encoded);
      setHandshakeStage('offer-ready');
    } catch (err) {
      setHandshakeStage('idle');
      setHandshakeError(err instanceof Error ? err.message : 'Не удалось создать авто-QR.');
    }
  }, []);

  const acceptInviteQR = useCallback(
    async (rawToken: string) => {
      const me = identityRef.current;
      if (!me) return;
      setHandshakeError('');
      try {
        const invite = decodeInvitePayload(rawToken);
        if (invite.fp === me.fingerprint) {
          throw new Error('Вы отсканировали свой собственный QR-код.');
        }
        upsertContact(
          invite.fp,
          invite.name,
          invite.words,
          undefined,
          undefined,
          false,
          invite.secret,
          { allowSecretUpdate: true }
        );
        setConnectionStatuses((prev) => ({ ...prev, [invite.fp]: 'connecting' }));
        scheduleConnectTimeout(invite.fp, 15000);
        setHandshakeStage('idle');
        setLastConnectedContactId(invite.fp);

        if (nostrRef.current) {
          nostrRef.current.publish(invite.secret, {
            t: 'here',
            from: me.fingerprint,
            name: me.displayName,
            words: me.safetyWords,
            ts: Date.now(),
            bootId: bootIdRef.current,
          });
        }
      } catch (err) {
        setHandshakeError(err instanceof Error ? err.message : 'Ошибка чтения QR-кода контакта.');
      }
    },
    [scheduleConnectTimeout, upsertContact]
  );

  const reconnectRelays = useCallback(() => {
    nostrRef.current?.destroy();
    nostrRef.current = null;
    setConnectedRelayCount(0);
    negotiatingPeersRef.current.clear();
    lastHereReplyRef.current.clear();
    setRelayEpoch((n) => n + 1);
  }, []);

  const pingContactNow = useCallback(
    (contactId: string) => {
      const me = identityRef.current;
      const contact = contactsRef.current.find((c) => c.id === contactId);
      if (!me || !contact?.relaySecret) return;

      const existing = sessionsRef.current.get(contactId);
      if (existing?.dc?.readyState === 'open') {
        setConnectionStatuses((prev) => ({ ...prev, [contactId]: 'connected' }));
        setContactPhases((prev) => ({ ...prev, [contactId]: 'connected' }));
        return;
      }

      if (existing) {
        if (existing.pingTimer !== undefined) window.clearInterval(existing.pingTimer);
        existing.pc.close();
        sessionsRef.current.delete(contactId);
      }

      negotiatingPeersRef.current.delete(contactId);
      lastHereReplyRef.current.delete(contactId);

      // If no relays are connected at all, force a fresh relay pool rebuild
      const relayCount = nostrRef.current?.getConnectedRelayCount() ?? 0;
      if (!nostrRef.current || relayCount === 0) {
        setContactPhases((prev) => ({ ...prev, [contactId]: 'relay-connecting' }));
        reconnectRelays();
        return;
      }

      setConnectionStatuses((prev) => ({ ...prev, [contactId]: 'connecting' }));
      setContactPhases((prev) => ({ ...prev, [contactId]: 'searching' }));
      scheduleConnectTimeout(contactId, 12000);

      nostrRef.current.publish(contact.relaySecret, {
        t: 'here',
        from: me.fingerprint,
        name: me.displayName,
        words: me.safetyWords,
        ts: Date.now(),
        bootId: bootIdRef.current,
        force: true,
      });
    },
    [reconnectRelays, scheduleConnectTimeout]
  );

  const resetHandshake = useCallback(() => {
    clearHandshakeTimer();
    if (pendingOfferSessionRef.current) {
      pendingOfferSessionRef.current.pc.close();
      pendingOfferSessionRef.current = null;
    }
    setOfferToken('');
    setAnswerToken('');
    setInviteToken('');
    setPendingInviteSecret('');
    setHandshakeError('');
    setHandshakeStage('idle');
  }, [clearHandshakeTimer]);

  // Build stable subscription key so contact message updates never reset relay sockets
  const roomSecretsKey = Array.from(
    new Set([
      ...contacts.map((c) => c.relaySecret).filter((s): s is string => Boolean(s)),
      ...(pendingInviteSecret ? [pendingInviteSecret] : []),
    ])
  )
    .sort()
    .join(',');

  const myFingerprint = identity?.fingerprint || '';

  // Decentralized encrypted Nostr signaling bus for automatic P2P reconnection
  useEffect(() => {
    const shouldRun =
      networkMode === 'internet' &&
      relayConfig.enabled &&
      Boolean(myFingerprint) &&
      roomSecretsKey.length > 0;

    if (!shouldRun) {
      nostrRef.current?.destroy();
      nostrRef.current = null;
      setConnectedRelayCount(0);
      return;
    }

    const client = nostrRef.current ?? new NostrSignalingClient();
    nostrRef.current = client;

    const secrets = roomSecretsKey.split(',').filter(Boolean);
    const relays = parseRelayList(relayConfig.relays);

    const flushPendingIce = async (session: PeerSession, peerFp?: string) => {
      if (!session.pc.remoteDescription) return;
      if (peerFp) {
        const early = earlyIceRef.current.get(peerFp);
        if (early && early.length > 0) {
          earlyIceRef.current.delete(peerFp);
          const now = Date.now();
          for (const item of early) {
            if (now - item.ts < 15000) {
              await session.pc.addIceCandidate(item.cand).catch(() => {});
            }
          }
        }
      }
      if (session.pendingIce.length === 0) return;
      const queued = session.pendingIce.splice(0, session.pendingIce.length);
      for (const cand of queued) {
        await session.pc.addIceCandidate(cand).catch(() => {});
      }
    };

    const publishHereForDisconnected = () => {
      const me = identityRef.current;
      if (!me || !nostrRef.current) return;
      const payload: RelaySignal = {
        t: 'here',
        from: me.fingerprint,
        name: me.displayName,
        words: me.safetyWords,
        ts: Date.now(),
        bootId: bootIdRef.current,
      };

      const targetSecrets = new Set<string>();
      contactsRef.current.forEach((c) => {
        if (!c.relaySecret) return;
        const sess = sessionsRef.current.get(c.id);
        if (sess?.dc?.readyState === 'open') return;
        targetSecrets.add(c.relaySecret);
      });
      if (pendingInviteSecretRef.current) {
        targetSecrets.add(pendingInviteSecretRef.current);
      }

      targetSecrets.forEach((sec) => {
        nostrRef.current?.publish(sec, payload);
      });
    };

    const closeDeadSession = (peerFp: string, session: PeerSession) => {
      if (session.pingTimer !== undefined) {
        window.clearInterval(session.pingTimer);
        session.pingTimer = undefined;
      }
      if (sessionsRef.current.get(peerFp) === session) {
        sessionsRef.current.delete(peerFp);
      }
      try {
        session.pc.close();
      } catch {
        // ignore
      }
    };

    const handleSignal = async (relaySecret: string, signal: RelaySignal) => {
      const me = identityRef.current;
      if (!me || signal.from === me.fingerprint) return;

      const peerFp = signal.from;
      // Block cross-room spoofing: a peer in Room B must never claim to be a contact from Room A
      const knownForRoom = contactsRef.current.find((c) => c.id === peerFp);
      if (
        knownForRoom?.relaySecret &&
        knownForRoom.relaySecret !== relaySecret &&
        relaySecret !== pendingInviteSecretRef.current
      ) {
        return;
      }

      let existingSession = sessionsRef.current.get(peerFp);
      let isAlreadyOpen = existingSession?.dc?.readyState === 'open';

      if (signal.t === 'msg') {
        if (signal.to !== me.fingerprint) return;
        let verifiedPub: JsonWebKey | undefined;
        let derivedWords = knownForRoom?.safetyWords || signal.words;
        let verified = false;

        if (signal.pub) {
          try {
            const fpCheck = await verifyFingerprintMatchesPublicKey(signal.pub, peerFp);
            if (!fpCheck.ok) return;
            if (
              knownForRoom?.publicKeyJwk &&
              !publicKeysMatch(knownForRoom.publicKeyJwk, signal.pub)
            ) {
              return;
            }
            if (signal.sig) {
              const signedStr = `klyuch-msg-v2|${peerFp}|${signal.to}|${signal.id}|${signal.ts}|${signal.text}`;
              const sigOk = await verifyPayloadSignature(signal.pub, signedStr, signal.sig);
              if (!sigOk) return;
              verified = true;
            }
            verifiedPub = signal.pub;
            derivedWords = fpCheck.safetyWords;
          } catch {
            return;
          }
        }

        const alreadyExists = (messagesRef.current[peerFp] || []).some((m) => m.id === signal.id);
        if (!alreadyExists) {
          upsertContact(
            peerFp,
            signal.name,
            derivedWords,
            undefined,
            undefined,
            false,
            relaySecret,
            { publicKeyJwk: verifiedPub, verified }
          );
          const isRecent = Date.now() - signal.ts < 2 * 60 * 1000;
          if (isRecent) playMessageChime();
          if (document.visibilityState !== 'visible' || !document.hasFocus()) {
            void showAppNotification(signal.name || 'Ключ', signal.text, `msg-${peerFp}`);
          }
          appendMessage(
            peerFp,
            {
              id: signal.id,
              contactId: peerFp,
              sender: 'peer',
              text: signal.text,
              timestamp: signal.ts,
              status: 'delivered',
              kind: 'text',
              replyTo: signal.replyTo,
            },
            true
          );
        }
        // Confirm receipt via offline mailbox so sender gets double-check even across separate sessions
        void nostrRef.current?.publishMailbox(relaySecret, {
          t: 'msg-ack',
          from: me.fingerprint,
          to: peerFp,
          id: signal.id,
          ts: Date.now(),
        });
        return;
      }

      if (signal.t === 'msg-ack') {
        if (signal.to !== me.fingerprint) return;
        setMessagesByContact((prev) => {
          const list = prev[peerFp] || [];
          if (!list.some((m) => m.id === signal.id && m.status !== 'delivered')) return prev;
          return {
            ...prev,
            [peerFp]: list.map((m) =>
              m.id === signal.id ? { ...m, status: 'delivered' } : m
            ),
          };
        });
        return;
      }

      if (signal.t === 'bye') {
        lastPeerSeenRef.current.delete(peerFp);
        earlyIceRef.current.delete(peerFp);
        setLastPeerSeenAt((prev) => {
          const copy = { ...prev };
          delete copy[peerFp];
          return copy;
        });
        if (!isAlreadyOpen) {
          setContactPhases((prev) => ({ ...prev, [peerFp]: 'idle' }));
          setConnectionStatuses((prev) => ({ ...prev, [peerFp]: 'disconnected' }));
        }
        return;
      }

      const nowSeen = Date.now();
      lastPeerSeenRef.current.set(peerFp, nowSeen);
      setLastPeerSeenAt((prev) => ({ ...prev, [peerFp]: nowSeen }));
      if (!isAlreadyOpen) {
        setContactPhases((prev) =>
          prev[peerFp] === 'connected' ? prev : { ...prev, [peerFp]: 'handshaking' }
        );
      }

      if (signal.t === 'here') {
        const matchedInvite = pendingInviteSecretRef.current === relaySecret;
        upsertContact(peerFp, signal.name, signal.words, undefined, undefined, false, relaySecret);
        if (matchedInvite) {
          setPendingInviteSecret('');
          setInviteToken('');
          setHandshakeStage('idle');
          setLastConnectedContactId(peerFp);
        }

        if (isAlreadyOpen && existingSession) {
          // If peer restarted app (new bootId) or manually pressed Retry (force), drop zombie channel immediately
          const peerRebooted = Boolean(
            signal.bootId &&
              existingSession.peerBootId &&
              signal.bootId !== existingSession.peerBootId
          );
          if (peerRebooted || signal.force) {
            closeDeadSession(peerFp, existingSession);
            existingSession = undefined;
            isAlreadyOpen = false;
            negotiatingPeersRef.current.delete(peerFp);
          } else {
            // Verify live channel immediately with a fast ping; if silent after 1.8s, close zombie
            const probeSentAt = Date.now();
            try {
              existingSession.dc?.send(JSON.stringify({ type: 'ping', ts: probeSentAt } satisfies DataPacket));
              const checkedSession = existingSession;
              window.setTimeout(() => {
                if (
                  sessionsRef.current.get(peerFp) === checkedSession &&
                  checkedSession.dc?.readyState === 'open' &&
                  (checkedSession.lastPongAt || 0) < probeSentAt
                ) {
                  closeDeadSession(peerFp, checkedSession);
                  setConnectionStatuses((prev) => ({ ...prev, [peerFp]: 'disconnected' }));
                  setContactPhases((prev) => ({ ...prev, [peerFp]: 'searching' }));
                  publishHereForDisconnected();
                }
              }, 1800);
            } catch {
              closeDeadSession(peerFp, existingSession);
              existingSession = undefined;
              isAlreadyOpen = false;
            }
            return;
          }
        }

        // Deterministic initiator avoids WebRTC offer glare
        const isInitiator = me.fingerprint > peerFp;
        if (isInitiator) {
          const lastAttempt = negotiatingPeersRef.current.get(peerFp) || 0;
          const hasAnswerAlready = existingSession?.pc.signalingState === 'stable';
          const isActivelyCheckingIce =
            existingSession &&
            hasAnswerAlready &&
            (existingSession.pc.connectionState === 'connecting' ||
              existingSession.pc.connectionState === 'new');
          // Hold active ICE checks up to 9s, but retry lost offer/answer after just 3.5s
          if (isActivelyCheckingIce && Date.now() - lastAttempt < 9000) return;
          if (!isActivelyCheckingIce && Date.now() - lastAttempt < 3500) return;
          negotiatingPeersRef.current.set(peerFp, Date.now());

          try {
            if (existingSession) {
              closeDeadSession(peerFp, existingSession);
            }

            const route = routeProfilesRef.current[peerFp];
            const hasTurn = Boolean(turnConfigRef.current.enabled && turnConfigRef.current.urls.trim());
            const preferRelay = Boolean(hasTurn && route?.preferredPolicy === 'relay');

            const pc = new RTCPeerConnection(
              getIceConfig(networkModeRef.current, turnConfigRef.current, preferRelay)
            );
            const session = wirePeerConnection(pc, peerFp, relaySecret);
            session.usedRelayPolicy = preferRelay;
            if (signal.bootId) session.peerBootId = signal.bootId;
            sessionsRef.current.set(peerFp, session);
            setConnectionStatuses((prev) => ({ ...prev, [peerFp]: 'connecting' }));
            scheduleConnectTimeout(peerFp, 14000);

            const dc = pc.createDataChannel('klyuch', { ordered: true });
            wireDataChannel(session, dc, peerFp);

            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            const rawIce = await collectIceCandidates(pc, 1400, true);
            const finalSdp = pc.localDescription?.sdp || offer.sdp || '';
            const ice = filterExtraCandidates(finalSdp, rawIce);

            await nostrRef.current?.publish(relaySecret, {
              t: 'offer',
              from: me.fingerprint,
              to: peerFp,
              sdp: finalSdp,
              ice,
              ts: Date.now(),
              bootId: bootIdRef.current,
            });
          } catch {
            negotiatingPeersRef.current.delete(peerFp);
          }
        } else {
          // Non-initiator gently reminds initiator that it is online (throttled)
          const lastReply = lastHereReplyRef.current.get(peerFp) || 0;
          if (Date.now() - lastReply < 2500) return;
          lastHereReplyRef.current.set(peerFp, Date.now());
          await nostrRef.current?.publish(relaySecret, {
            t: 'here',
            from: me.fingerprint,
            name: me.displayName,
            words: me.safetyWords,
            ts: Date.now(),
            bootId: bootIdRef.current,
          });
        }
        return;
      }

      if (signal.to !== me.fingerprint) return;

      if (signal.t === 'offer') {
        // Support in-place ICE restart without tearing down active calls/DataChannel
        if (signal.restart && existingSession && existingSession.pc.signalingState !== 'closed') {
          try {
            await existingSession.pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
            for (const cand of signal.ice) {
              await existingSession.pc
                .addIceCandidate({ candidate: cand, sdpMid: '0', sdpMLineIndex: 0 })
                .catch(() => {});
            }
            const answer = await existingSession.pc.createAnswer();
            await existingSession.pc.setLocalDescription(answer);
            const rawIce = await collectIceCandidates(existingSession.pc, 1400, true);
            const finalSdp = existingSession.pc.localDescription?.sdp || answer.sdp || '';
            const ice = filterExtraCandidates(finalSdp, rawIce);
            await nostrRef.current?.publish(relaySecret, {
              t: 'answer',
              from: me.fingerprint,
              to: peerFp,
              sdp: finalSdp,
              ice,
              ts: Date.now(),
              bootId: bootIdRef.current,
            });
            return;
          } catch {
            // Fall through to fresh PeerConnection below
          }
        }

        if (isAlreadyOpen && existingSession) {
          const peerRebooted = Boolean(
            signal.bootId &&
              existingSession.peerBootId &&
              signal.bootId !== existingSession.peerBootId
          );
          const isNewerOffer = signal.ts > (existingSession.openedAt || 0) + 1500;
          if (!peerRebooted && !isNewerOffer) return;
          closeDeadSession(peerFp, existingSession);
          existingSession = undefined;
          isAlreadyOpen = false;
        }

        const matchedInvite = pendingInviteSecretRef.current === relaySecret;
        if (matchedInvite) {
          setPendingInviteSecret('');
          setInviteToken('');
          setHandshakeStage('idle');
        }

        const lastAttempt = negotiatingPeersRef.current.get(peerFp) || 0;
        if (Date.now() - lastAttempt < 800) return;
        negotiatingPeersRef.current.set(peerFp, Date.now());

        try {
          if (existingSession) {
            closeDeadSession(peerFp, existingSession);
          }

          const route = routeProfilesRef.current[peerFp];
          const hasTurn = Boolean(turnConfigRef.current.enabled && turnConfigRef.current.urls.trim());
          const preferRelay = Boolean(hasTurn && route?.preferredPolicy === 'relay');

          const pc = new RTCPeerConnection(
            getIceConfig(networkModeRef.current, turnConfigRef.current, preferRelay)
          );
          const session = wirePeerConnection(pc, peerFp, relaySecret);
          session.usedRelayPolicy = preferRelay;
          if (signal.bootId) session.peerBootId = signal.bootId;
          sessionsRef.current.set(peerFp, session);
          setConnectionStatuses((prev) => ({ ...prev, [peerFp]: 'connecting' }));
          scheduleConnectTimeout(peerFp, 14000);

          pc.ondatachannel = (ev) => {
            wireDataChannel(session, ev.channel, peerFp);
          };

          await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
          for (const cand of signal.ice) {
            await pc.addIceCandidate({ candidate: cand, sdpMid: '0', sdpMLineIndex: 0 }).catch(() => {});
          }
          await flushPendingIce(session, peerFp);

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          const rawIce = await collectIceCandidates(pc, 900, true);
          const finalSdp = pc.localDescription?.sdp || answer.sdp || '';
          const ice = filterExtraCandidates(finalSdp, rawIce);

          await nostrRef.current?.publish(relaySecret, {
            t: 'answer',
            from: me.fingerprint,
            to: peerFp,
            sdp: finalSdp,
            ice,
            ts: Date.now(),
            bootId: bootIdRef.current,
          });
        } catch {
          negotiatingPeersRef.current.delete(peerFp);
        }
        return;
      }

      if (signal.t === 'answer') {
        const session = sessionsRef.current.get(peerFp);
        if (!session || session.pc.signalingState !== 'have-local-offer') return;
        if (signal.bootId) session.peerBootId = signal.bootId;
        try {
          await session.pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
          for (const cand of signal.ice) {
            await session.pc.addIceCandidate({ candidate: cand, sdpMid: '0', sdpMLineIndex: 0 }).catch(() => {});
          }
          await flushPendingIce(session, peerFp);
        } catch {
          // ignore stale answer
        }
        return;
      }

      if (signal.t === 'ice') {
        const session = sessionsRef.current.get(peerFp);
        if (!session) {
          const list = earlyIceRef.current.get(peerFp) || [];
          list.push({ cand: signal.cand, ts: Date.now() });
          earlyIceRef.current.set(peerFp, list.slice(-24));
          return;
        }
        if (!session.pc.remoteDescription) {
          session.pendingIce.push(signal.cand);
          return;
        }
        await session.pc.addIceCandidate(signal.cand).catch(() => {});
      }
    };

    let active = true;
    void client
      .subscribe(relays, secrets, (secret, signal) => {
        if (!active) return;
        void handleSignal(secret, signal);
      })
      .then(() => {
        if (!active) return;
        publishHereForDisconnected();
      });

    const initialTimer = window.setTimeout(() => {
      if (!active) return;
      setConnectedRelayCount(client.getConnectedRelayCount());
      publishHereForDisconnected();
    }, 800);

    const retryTimer = window.setTimeout(() => {
      if (!active) return;
      setConnectedRelayCount(client.getConnectedRelayCount());
      publishHereForDisconnected();
    }, 2200);

    const statusPoll = window.setInterval(() => {
      if (!active) return;
      setConnectedRelayCount(client.getConnectedRelayCount());
    }, 2500);

    const heartbeat = window.setInterval(() => {
      if (!active) return;
      publishHereForDisconnected();
    }, 7000);

    const wakeAndHeal = () => {
      if (!active) return;
      if (client.getConnectedRelayCount() === 0) {
        setRelayEpoch((n) => n + 1);
        return;
      }
      // Fast-probe open DataChannels so sleeping zombie sockets are cleared right away
      const now = Date.now();
      sessionsRef.current.forEach((session, cid) => {
        if (session.dc?.readyState === 'open' && now - (session.lastPongAt || 0) > 10000) {
          const probeAt = Date.now();
          try {
            session.dc.send(JSON.stringify({ type: 'ping', ts: probeAt } satisfies DataPacket));
            window.setTimeout(() => {
              if (
                sessionsRef.current.get(cid) === session &&
                (session.lastPongAt || 0) < probeAt
              ) {
                closeDeadSession(cid, session);
                publishHereForDisconnected();
              }
            }, 2200);
          } catch {
            closeDeadSession(cid, session);
          }
        }
      });
      publishHereForDisconnected();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        wakeAndHeal();
      }
    };
    const onOnline = () => {
      wakeAndHeal();
    };
    const onPageHide = () => {
      const me = identityRef.current;
      if (!me || !nostrRef.current) return;
      const bye: RelaySignal = { t: 'bye', from: me.fingerprint, ts: Date.now(), bootId: bootIdRef.current };
      contactsRef.current.forEach((c) => {
        if (c.relaySecret) nostrRef.current?.publishBestEffort(c.relaySecret, bye);
      });
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onOnline);
    window.addEventListener('online', onOnline);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);

    return () => {
      active = false;
      window.clearTimeout(initialTimer);
      window.clearTimeout(retryTimer);
      window.clearInterval(statusPoll);
      window.clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onOnline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
    };
  }, [
    appendMessage,
    myFingerprint,
    networkMode,
    relayConfig.enabled,
    relayConfig.relays,
    relayEpoch,
    roomSecretsKey,
    scheduleConnectTimeout,
    upsertContact,
    wireDataChannel,
    wirePeerConnection,
  ]);

  // Destroy Nostr relay pool on hook unmount
  useEffect(() => {
    return () => {
      nostrRef.current?.destroy();
      nostrRef.current = null;
    };
  }, []);

  const sendMessage = useCallback(
    (contactId: string, text: string, replyTo?: ReplyQuote) => {
      const clean = text.trim();
      if (!clean) return false;
      const session = sessionsRef.current.get(contactId);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const ts = Date.now();

      const msg: ChatMessage = {
        id,
        contactId,
        sender: 'me',
        text: clean,
        timestamp: ts,
        status: session?.dc?.readyState === 'open' ? 'sent' : 'sending',
        kind: 'text',
        ...(replyTo ? { replyTo } : {}),
      };
      appendMessage(contactId, msg, false);

      if (session?.dc?.readyState === 'open') {
        const pkt: DataPacket = {
          type: 'msg',
          id,
          text: clean,
          ts,
          ...(replyTo ? { replyTo } : {}),
        };
        session.dc.send(JSON.stringify(pkt));
        return true;
      }

      // Peer is offline — send E2EE message to stored Nostr mailbox (kind 1059) so they get it on next open
      const me = identityRef.current;
      const contact = contactsRef.current.find((c) => c.id === contactId);
      if (
        me &&
        contact?.relaySecret &&
        networkModeRef.current === 'internet' &&
        relayConfigRef.current.enabled &&
        nostrRef.current
      ) {
        const signedStr = `klyuch-msg-v2|${me.fingerprint}|${contactId}|${id}|${ts}|${clean}`;
        void signPayload(me.privateKeyJwk, signedStr)
          .catch(() => '')
          .then((sig) =>
            nostrRef.current?.publishMailbox(contact.relaySecret!, {
              t: 'msg',
              from: me.fingerprint,
              to: contactId,
              id,
              text: clean,
              name: me.displayName,
              words: me.safetyWords,
              ts,
              pub: me.publicKeyJwk,
              ...(sig ? { sig } : {}),
              ...(replyTo ? { replyTo } : {}),
            })
          )
          .then((ok) => {
            if (!ok) return;
            setMessagesByContact((prev) => {
              const list = prev[contactId] || [];
              return {
                ...prev,
                [contactId]: list.map((m) =>
                  m.id === id && m.status === 'sending' ? { ...m, status: 'sent' } : m
                ),
              };
            });
          });
        return true;
      }
      return false;
    },
    [appendMessage]
  );

  const startCall = useCallback(
    async (contactId: string, mode: 'audio' | 'video') => {
      setCallError('');
      const session = sessionsRef.current.get(contactId);
      if (!session || session.dc?.readyState !== 'open') {
        throw new Error('Собеседник не подключён. Сначала установите прямое P2P-соединение.');
      }

      if (session.pc.signalingState !== 'stable') {
        await session.pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: mode === 'video' ? buildVideoConstraints('user') : false,
      });

      localStreamRef.current = stream;
      setLocalStream(stream);

      stream.getTracks().forEach((track) => {
        session.pc.addTrack(track, stream);
      });
      await applyHighQualityEncoding(session.pc);

      const callId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const offer = await session.pc.createOffer();
      await session.pc.setLocalDescription(offer);

      setActiveCall({
        callId,
        contactId,
        direction: 'outgoing',
        mode,
        status: 'ringing',
        isMuted: false,
        isCameraOff: mode !== 'video',
        cameraFacing: 'user',
      });

      const pkt: DataPacket = {
        type: 'call-offer',
        callId,
        sdp: session.pc.localDescription?.sdp || offer.sdp || '',
        mode,
      };
      session.dc.send(JSON.stringify(pkt));
    },
    []
  );

  const acceptIncomingCall = useCallback(async () => {
    setCallError('');
    const cur = activeCallRef.current;
    if (!cur || cur.direction !== 'incoming') return;
    const session = sessionsRef.current.get(cur.contactId);
    if (!session || !session.pendingOfferSdp || session.dc?.readyState !== 'open') {
      finishCallLocally('ended');
      return;
    }

    stopRingtone();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: cur.mode === 'video' ? buildVideoConstraints('user') : false,
      });

      // Guard if caller cancelled while user was responding to permission prompt
      if (!activeCallRef.current || activeCallRef.current.callId !== cur.callId) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      localStreamRef.current = stream;
      setLocalStream(stream);

      await session.pc.setRemoteDescription({ type: 'offer', sdp: session.pendingOfferSdp });
      session.pendingOfferSdp = undefined;

      stream.getTracks().forEach((track) => {
        session.pc.addTrack(track, stream);
      });
      await applyHighQualityEncoding(session.pc);

      const answer = await session.pc.createAnswer();
      await session.pc.setLocalDescription(answer);

      const pkt: DataPacket = {
        type: 'call-answer',
        callId: cur.callId,
        sdp: session.pc.localDescription?.sdp || answer.sdp || '',
      };
      session.dc.send(JSON.stringify(pkt));

      setActiveCall((prev) =>
        prev ? { ...prev, status: 'active', startedAt: Date.now(), cameraFacing: 'user' } : null
      );
    } catch {
      setCallError('Нет доступа к микрофону или камере для ответа на звонок.');
      const sess = sessionsRef.current.get(cur.contactId);
      if (sess?.dc?.readyState === 'open') {
        sess.dc.send(JSON.stringify({ type: 'call-end', callId: cur.callId, reason: 'declined' } satisfies DataPacket));
      }
      finishCallLocally('declined');
    }
  }, [finishCallLocally]);

  const endOrDeclineCall = useCallback(() => {
    const cur = activeCallRef.current;
    if (!cur) return;
    const reason = cur.direction === 'incoming' && cur.status === 'ringing' ? 'declined' : 'ended';
    const session = sessionsRef.current.get(cur.contactId);
    if (session?.dc?.readyState === 'open') {
      const pkt: DataPacket = { type: 'call-end', callId: cur.callId, reason };
      session.dc.send(JSON.stringify(pkt));
    }
    finishCallLocally(reason);
  }, [finishCallLocally]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    setActiveCall((prev) => {
      if (!prev) return null;
      const nextMuted = !prev.isMuted;
      stream.getAudioTracks().forEach((t) => {
        t.enabled = !nextMuted;
      });
      return { ...prev, isMuted: nextMuted };
    });
  }, []);

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    setActiveCall((prev) => {
      if (!prev) return null;
      const nextOff = !prev.isCameraOff;
      stream.getVideoTracks().forEach((t) => {
        t.enabled = !nextOff;
      });
      return { ...prev, isCameraOff: nextOff };
    });
  }, []);

  const switchCamera = useCallback(async () => {
    const cur = activeCallRef.current;
    const oldStream = localStreamRef.current;
    if (!cur || cur.mode !== 'video' || !oldStream || switchingCameraRef.current) return;

    switchingCameraRef.current = true;
    const nextFacing: 'user' | 'environment' = cur.cameraFacing === 'environment' ? 'user' : 'environment';

    try {
      const newVideoStream = await navigator.mediaDevices.getUserMedia({
        video: { ...buildVideoConstraints(nextFacing), facingMode: { exact: nextFacing } },
        audio: false,
      }).catch(() =>
        navigator.mediaDevices.getUserMedia({
          video: buildVideoConstraints(nextFacing),
          audio: false,
        })
      );

      const newTrack = newVideoStream.getVideoTracks()[0];
      if (!newTrack) return;

      newTrack.enabled = !cur.isCameraOff;
      const oldTrack = oldStream.getVideoTracks()[0];

      const session = sessionsRef.current.get(cur.contactId);
      const videoSender = session?.pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(newTrack);
        if (session) {
          await applyHighQualityEncoding(session.pc);
        }
      }

      if (oldTrack) {
        oldStream.removeTrack(oldTrack);
        oldTrack.stop();
      }
      oldStream.addTrack(newTrack);

      const refreshed = new MediaStream(oldStream.getTracks());
      localStreamRef.current = refreshed;
      setLocalStream(refreshed);
      setActiveCall((prev) => (prev ? { ...prev, cameraFacing: nextFacing } : null));
    } catch {
      // Device may have only one camera
    } finally {
      switchingCameraRef.current = false;
    }
  }, []);

  const markContactRead = useCallback((contactId: string) => {
    setContacts((prev) =>
      prev.map((c) => (c.id === contactId && c.unreadCount > 0 ? { ...c, unreadCount: 0 } : c))
    );
  }, []);

  const updateDisplayName = useCallback((name: string) => {
    const nextName = name.trim().slice(0, 32) || 'Мой телефон';
    const current = identityRef.current || loadJson<Identity | null>(STORAGE_IDENTITY, null);
    if (!current) return;
    const updated: Identity = { ...current, displayName: nextName };
    identityRef.current = updated;
    try {
      localStorage.setItem(STORAGE_IDENTITY, JSON.stringify(updated));
    } catch {
      // ignore
    }
    setIdentity(updated);

    sessionsRef.current.forEach((session) => {
      if (session.dc?.readyState === 'open') {
        const dc = session.dc;
        const localDtls = extractDtlsFingerprint(session.pc.localDescription?.sdp);
        const remoteDtls = extractDtlsFingerprint(session.pc.remoteDescription?.sdp);
        const bootId = bootIdRef.current;
        const payloadStr = `klyuch-hello-v2|${updated.fingerprint}|${updated.displayName}|${localDtls}|${remoteDtls}|${bootId}`;
        void signPayload(updated.privateKeyJwk, payloadStr)
          .catch(() => '')
          .then((sig) => {
            if (dc.readyState !== 'open') return;
            try {
              const hello: DataPacket = {
                type: 'hello',
                fp: updated.fingerprint,
                name: updated.displayName,
                words: updated.safetyWords,
                bootId,
                pub: updated.publicKeyJwk,
                ...(sig ? { sig } : {}),
              };
              dc.send(JSON.stringify(hello));
            } catch {
              // ignore
            }
          });
      }
    });

    if (nostrRef.current && relayConfigRef.current.enabled && networkModeRef.current === 'internet') {
      contactsRef.current.forEach((contact) => {
        if (contact.relaySecret) {
          try {
            nostrRef.current?.publish(contact.relaySecret, {
              t: 'here',
              from: updated.fingerprint,
              name: updated.displayName,
              words: updated.safetyWords,
              ts: Date.now(),
              bootId: bootIdRef.current,
            });
          } catch {
            // ignore
          }
        }
      });
    }
  }, []);

  const renameContact = useCallback((contactId: string, name: string) => {
    const nextName = name.trim().slice(0, 40);
    if (!nextName) return;
    setContacts((prev) =>
      prev.map((c) =>
        c.id === contactId ? { ...c, displayName: nextName, nameLocked: true } : c
      )
    );
  }, []);

  const regenerateKeyPair = useCallback(async () => {
    const currentName = identityRef.current?.displayName || 'Мой телефон';
    const fresh = await generateIdentity(currentName);
    setIdentity(fresh);
  }, []);

  const sendFileMessage = useCallback(
    async (
      contactId: string,
      file: File,
      kindOverride?: 'image' | 'file' | 'audio',
      durationSec?: number
    ) => {
      const session = sessionsRef.current.get(contactId);
      const dc = session?.dc;
      if (!dc || dc.readyState !== 'open') {
        throw new Error('Для отправки фото, файлов и голосовых нужно активное P2P-соединение.');
      }

      const kind: 'image' | 'file' | 'audio' =
        kindOverride || (file.type.startsWith('image/') ? 'image' : file.type.startsWith('audio/') ? 'audio' : 'file');

      // Always send files and photos byte-for-byte in original quality without compression
      const prepared = {
        blob: file,
        name: file.name || (kind === 'image' ? 'photo' : 'file'),
        mime: file.type || 'application/octet-stream',
      };

      if (prepared.blob.size > MAX_FILE_SIZE_BYTES) {
        throw new Error('Файл больше 100 МБ — уменьшите размер для прямой передачи.');
      }

      // Compute safe raw chunk size under SCTP maxMessageSize (accounting for base64 + JSON overhead)
      const sctpMax = session.pc.sctp?.maxMessageSize;
      const chunkSize =
        typeof sctpMax === 'number' && sctpMax > 2048
          ? Math.min(CHUNK_SIZE_BYTES, Math.max(4096, Math.floor((sctpMax - 512) * 0.7)))
          : CHUNK_SIZE_BYTES;

      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const ts = Date.now();
      const buffer = await prepared.blob.arrayBuffer();
      const totalChunks = Math.max(1, Math.ceil(buffer.byteLength / chunkSize));
      const mediaUrl =
        prepared.blob.size > 180_000
          ? URL.createObjectURL(prepared.blob)
          : await blobToDataUrl(prepared.blob);

      const label =
        kind === 'image' ? 'Фото' : kind === 'audio' ? 'Голосовое сообщение' : prepared.name;

      appendMessage(
        contactId,
        {
          id,
          contactId,
          sender: 'me',
          text: label,
          timestamp: ts,
          status: 'sending',
          kind,
          mediaName: prepared.name,
          mediaMime: prepared.mime,
          mediaSize: buffer.byteLength,
          mediaDataUrl: mediaUrl,
          callDurationSec: durationSec,
          transferProgress: 0,
        },
        false
      );

      const waitForBufferDrain = () =>
        new Promise<void>((resolve, reject) => {
          if (dc.readyState !== 'open') {
            reject(new Error('Соединение прервалось во время передачи файла.'));
            return;
          }
          if (dc.bufferedAmount <= 128 * 1024) {
            resolve();
            return;
          }
          let done = false;
          const startedAt = Date.now();
          const cleanup = () => {
            done = true;
            dc.removeEventListener('bufferedamountlow', onLow);
            window.clearInterval(poll);
          };
          const finish = (err?: Error) => {
            if (done) return;
            cleanup();
            if (err) reject(err);
            else resolve();
          };
          const onLow = () => {
            if (dc.bufferedAmount <= 64 * 1024) finish();
          };
          dc.bufferedAmountLowThreshold = 64 * 1024;
          dc.addEventListener('bufferedamountlow', onLow);
          const poll = window.setInterval(() => {
            if (dc.readyState !== 'open') {
              finish(new Error('Соединение прервалось во время передачи файла.'));
            } else if (dc.bufferedAmount <= 64 * 1024) {
              finish();
            } else if (Date.now() - startedAt > 20000) {
              finish(new Error('Канал перегружен или собеседник перестал принимать данные.'));
            }
          }, 30);
        });

      try {
        dc.send(
          JSON.stringify({
            type: 'file-start',
            id,
            kind,
            name: prepared.name,
            mime: prepared.mime,
            size: buffer.byteLength,
            totalChunks,
            ts,
            durationSec,
          } satisfies DataPacket)
        );

        for (let i = 0; i < totalChunks; i++) {
          if (dc.readyState !== 'open') {
            throw new Error('Соединение прервалось во время передачи файла.');
          }
          await waitForBufferDrain();

          const slice = buffer.slice(i * chunkSize, (i + 1) * chunkSize);
          session.lastPongAt = Date.now();
          dc.send(
            JSON.stringify({
              type: 'file-chunk',
              id,
              index: i,
              data: arrayBufferToBase64(slice),
            } satisfies DataPacket)
          );

          const pct = Math.min(99, Math.round(((i + 1) / totalChunks) * 100));
          if (i === 0 || pct % 15 === 0 || i === totalChunks - 1) {
            setMessagesByContact((prev) => {
              const list = prev[contactId] || [];
              return {
                ...prev,
                [contactId]: list.map((m) => (m.id === id ? { ...m, transferProgress: pct } : m)),
              };
            });
          }

          // Yield periodically so UI updates and incoming pings/acks aren't starved on mobile
          if (i % 4 === 3) {
            await new Promise<void>((r) => window.setTimeout(r, 0));
          }
        }

        if (dc.readyState !== 'open') {
          throw new Error('Соединение закрылось до завершения отправки файла.');
        }
        dc.send(JSON.stringify({ type: 'file-end', id } satisfies DataPacket));

        setMessagesByContact((prev) => {
          const list = prev[contactId] || [];
          return {
            ...prev,
            [contactId]: list.map((m) =>
              m.id === id ? { ...m, status: 'sent', transferProgress: 100 } : m
            ),
          };
        });
      } catch (err) {
        // Remove stuck sending bubble on hard failure so user gets clear feedback and can retry
        setMessagesByContact((prev) => {
          const list = prev[contactId] || [];
          return {
            ...prev,
            [contactId]: list.filter((m) => m.id !== id),
          };
        });
        throw err instanceof Error
          ? err
          : new Error('Ошибка отправки файла по прямому P2P-каналу.');
      }
    },
    [appendMessage]
  );

  const disconnectContact = useCallback((contactId: string) => {
    const session = sessionsRef.current.get(contactId);
    if (session) {
      if (session.pingTimer !== undefined) {
        window.clearInterval(session.pingTimer);
        session.pingTimer = undefined;
      }
      session.pc.close();
      sessionsRef.current.delete(contactId);
    }
    setConnectionStatuses((prev) => ({ ...prev, [contactId]: 'disconnected' }));
  }, []);

  const deleteMessage = useCallback((contactId: string, messageId: string) => {
    setMessagesByContact((prev) => {
      const current = prev[contactId] || [];
      const next = current.filter((m) => m.id !== messageId);
      const last = next[next.length - 1];
      setContacts((prevContacts) =>
        prevContacts.map((c) =>
          c.id === contactId
            ? {
                ...c,
                lastMessage: last ? last.text : undefined,
                lastTimestamp: last ? last.timestamp : undefined,
              }
            : c
        )
      );
      return { ...prev, [contactId]: next };
    });
  }, []);

  const deleteContact = useCallback(
    (contactId: string) => {
      disconnectContact(contactId);
      setContacts((prev) => prev.filter((c) => c.id !== contactId));
      setMessagesByContact((prev) => {
        const copy = { ...prev };
        delete copy[contactId];
        return copy;
      });
    },
    [disconnectContact]
  );

  const exportBackupData = useCallback((): string => {
    const sanitizedMessages: Record<string, ChatMessage[]> = {};
    for (const [cid, list] of Object.entries(messagesRef.current)) {
      sanitizedMessages[cid] = list.slice(-200).map((m) => {
        if (
          m.mediaDataUrl &&
          (m.mediaDataUrl.length > 180_000 || m.mediaDataUrl.startsWith('blob:'))
        ) {
          const { mediaDataUrl: _drop, ...rest } = m;
          return { ...rest, transferProgress: undefined };
        }
        return { ...m, transferProgress: undefined };
      });
    }
    return JSON.stringify(
      {
        app: 'klyuch-p2p',
        backupVersion: 1,
        exportedAt: Date.now(),
        identity: identityRef.current,
        contacts: contactsRef.current,
        messagesByContact: sanitizedMessages,
        turnConfig: turnConfigRef.current,
        relayConfig: relayConfigRef.current,
        routeProfiles: routeProfilesRef.current,
      },
      null,
      2
    );
  }, []);

  const importBackupData = useCallback((rawJson: string): { contactsCount: number } => {
    const parsed = JSON.parse(rawJson) as {
      app?: string;
      identity?: Identity;
      contacts?: Contact[];
      messagesByContact?: Record<string, ChatMessage[]>;
      turnConfig?: TurnConfig;
      relayConfig?: RelayConfig;
      routeProfiles?: Record<string, PeerRouteProfile>;
    };
    if (parsed.app !== 'klyuch-p2p' || !parsed.identity?.fingerprint) {
      throw new Error('Файл не похож на резервную копию «Ключ».');
    }

    sessionsRef.current.forEach((s) => {
      if (s.pingTimer !== undefined) window.clearInterval(s.pingTimer);
      try {
        s.pc.close();
      } catch {
        // ignore
      }
    });
    sessionsRef.current.clear();

    setIdentity(parsed.identity);
    const nextContacts = Array.isArray(parsed.contacts) ? parsed.contacts : [];
    setContacts(nextContacts);
    if (parsed.messagesByContact && typeof parsed.messagesByContact === 'object') {
      setMessagesByContact(parsed.messagesByContact);
    }
    if (parsed.turnConfig && typeof parsed.turnConfig === 'object') {
      setTurnConfig(parsed.turnConfig);
    }
    if (parsed.relayConfig && typeof parsed.relayConfig === 'object') {
      setRelayConfig(parsed.relayConfig);
    }
    if (parsed.routeProfiles && typeof parsed.routeProfiles === 'object') {
      setRouteProfiles(parsed.routeProfiles);
    }
    setConnectionStatuses({});
    setContactPhases({});
    negotiatingPeersRef.current.clear();
    lastHereReplyRef.current.clear();
    setRelayEpoch((n) => n + 1);
    return { contactsCount: nextContacts.length };
  }, []);

  const clearRouteMemory = useCallback(() => {
    setRouteProfiles({});
    try {
      localStorage.removeItem(STORAGE_ROUTES);
    } catch {
      // ignore
    }
  }, []);

  const onlinePresence: Record<string, PeerPresence> = {};
  contacts.forEach((c) => {
    if (connectionStatuses[c.id] === 'connected') {
      onlinePresence[c.id] = 'p2p';
    } else {
      const seenAt = lastPeerSeenAt[c.id];
      if (connectedRelayCount > 0 && seenAt && presenceNow - seenAt < 18000) {
        onlinePresence[c.id] = 'relay';
      } else {
        onlinePresence[c.id] = 'offline';
      }
    }
  });

  return {
    identity,
    contacts,
    messagesByContact,
    connectionStatuses,
    contactPhases,
    lastPeerSeenAt,
    onlinePresence,
    routeProfiles,
    networkMode,
    setNetworkMode,
    turnConfig,
    setTurnConfig,
    relayConfig,
    setRelayConfig,
    connectedRelayCount,
    totalRelayCount: parseRelayList(relayConfig.relays).length,
    handshakeStage,
    offerToken,
    answerToken,
    inviteToken,
    handshakeError,
    activeCall,
    callError,
    setCallError,
    localStream,
    remoteStream,
    lastConnectedContactId,
    setLastConnectedContactId,
    createOfferQR,
    acceptOfferCreateAnswer,
    completeWithAnswer,
    createInviteQR,
    acceptInviteQR,
    pingContactNow,
    reconnectRelays,
    resetHandshake,
    sendMessage,
    deleteMessage,
    sendFileMessage,
    startCall,
    acceptIncomingCall,
    endOrDeclineCall,
    toggleMute,
    toggleCamera,
    switchCamera,
    markContactRead,
    updateDisplayName,
    renameContact,
    regenerateKeyPair,
    disconnectContact,
    deleteContact,
    exportBackupData,
    importBackupData,
    clearRouteMemory,
  };
}
