import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActiveCall,
  ChatMessage,
  ConnectionStatus,
  Contact,
  HandshakePayload,
  HandshakeStage,
  Identity,
  NetworkMode,
  TurnConfig,
} from '../types';
import {
  decodeHandshakePayload,
  encodeHandshakePayload,
  generateIdentity,
} from '../utils/cryptoIdentity';
import {
  CHUNK_SIZE_BYTES,
  MAX_FILE_SIZE_BYTES,
  arrayBufferToBase64,
  base64ToUint8Array,
  blobToDataUrl,
  compressImageIfNeeded,
} from '../utils/mediaTransfer';
import { playMessageChime, startRingtone, stopRingtone } from '../utils/ringtone';

const STORAGE_IDENTITY = 'klyuch_identity_v1';
const STORAGE_CONTACTS = 'klyuch_contacts_v1';
const STORAGE_MESSAGES = 'klyuch_messages_v1';
const STORAGE_NET_MODE = 'klyuch_network_mode_v1';
const STORAGE_TURN = 'klyuch_turn_v1';

const DEFAULT_TURN_CONFIG: TurnConfig = {
  enabled: false,
  urls: '',
  username: '',
  credential: '',
};

type DataPacket =
  | { type: 'hello'; fp: string; name: string; words: string }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number }
  | { type: 'msg'; id: string; text: string; ts: number }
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
  chunks: Array<string | undefined>;
  ts: number;
  durationSec?: number;
}

interface PeerSession {
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  remoteStream: MediaStream;
  pendingOfferSdp?: string;
  contactId?: string;
  pingTimer?: number;
  lastPongAt?: number;
}

function getIceConfig(mode: NetworkMode, turnConfig: TurnConfig): RTCConfiguration {
  if (mode === 'local-only') {
    return { iceServers: [] };
  }
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  if (turnConfig.enabled && turnConfig.urls.trim()) {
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
  return { iceServers };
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

function collectIceCandidates(pc: RTCPeerConnection, timeoutMs = 2200): Promise<string[]> {
  return new Promise((resolve) => {
    const candidates: string[] = [];
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      pc.removeEventListener('icegatheringstatechange', onState);
      pc.removeEventListener('icecandidate', onCand);
      resolve(candidates);
    };

    const timer = window.setTimeout(finish, timeoutMs);

    const onCand = (ev: RTCPeerConnectionIceEvent) => {
      if (ev.candidate && ev.candidate.candidate) {
        candidates.push(ev.candidate.candidate);
      } else if (!ev.candidate) {
        window.clearTimeout(timer);
        finish();
      }
    };

    const onState = () => {
      if (pc.iceGatheringState === 'complete') {
        window.clearTimeout(timer);
        finish();
      }
    };

    pc.addEventListener('icecandidate', onCand);
    pc.addEventListener('icegatheringstatechange', onState);
    if (pc.iceGatheringState === 'complete') {
      window.clearTimeout(timer);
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
  const [connectionStatuses, setConnectionStatuses] = useState<Record<string, ConnectionStatus>>({});
  const [handshakeStage, setHandshakeStage] = useState<HandshakeStage>('idle');
  const [offerToken, setOfferToken] = useState<string>('');
  const [answerToken, setAnswerToken] = useState<string>('');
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
  const messagesRef = useRef<Record<string, ChatMessage[]>>(messagesByContact);
  const disconnectTimersRef = useRef<Map<string, number>>(new Map());
  const handshakeTimerRef = useRef<number | null>(null);
  const switchingCameraRef = useRef(false);
  const incomingTransfersRef = useRef<Map<string, IncomingTransfer>>(new Map());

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
          if (m.mediaDataUrl && m.mediaDataUrl.length > 180_000) {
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

  const upsertContact = useCallback(
    (fp: string, name: string, words: string, lastMsg?: string, ts?: number, incrementUnread = false) => {
      setContacts((prev) => {
        const existing = prev.find((c) => c.id === fp);
        if (existing) {
          return prev
            .map((c) =>
              c.id === fp
                ? {
                    ...c,
                    displayName: name || c.displayName,
                    safetyWords: words || c.safetyWords,
                    lastMessage: lastMsg ?? c.lastMessage,
                    lastTimestamp: ts ?? c.lastTimestamp,
                    unreadCount: incrementUnread ? c.unreadCount + 1 : c.unreadCount,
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
          lastMessage: lastMsg,
          lastTimestamp: ts,
          unreadCount: incrementUnread ? 1 : 0,
          addedAt: Date.now(),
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

    pending.forEach((m) => {
      const pkt: DataPacket = { type: 'msg', id: m.id, text: m.text, ts: m.timestamp };
      try {
        dc.send(JSON.stringify(pkt));
      } catch {
        // ignore send errors
      }
    });

    const pendingIds = new Set(pending.map((m) => m.id));
    setMessagesByContact((prev) => {
      const current = prev[contactId] || [];
      return {
        ...prev,
        [contactId]: current.map((m) => (pendingIds.has(m.id) ? { ...m, status: 'sent' } : m)),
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
          // Detect dead/sleeping peer tab promptly after ~45s of silence
          if (session.lastPongAt && Date.now() - session.lastPongAt > 45000) {
            stopKeepalive();
            if (session.contactId) {
              setConnectionStatuses((prev) => ({ ...prev, [session.contactId!]: 'disconnected' }));
            }
            return;
          }
          try {
            dc.send(JSON.stringify({ type: 'ping', ts: Date.now() } satisfies DataPacket));
          } catch {
            stopKeepalive();
          }
        }, 15000);
      };

      dc.onopen = () => {
        clearHandshakeTimer();
        startKeepalive();
        const me = identityRef.current;
        if (me) {
          const hello: DataPacket = {
            type: 'hello',
            fp: me.fingerprint,
            name: me.displayName,
            words: me.safetyWords,
          };
          dc.send(JSON.stringify(hello));
        }
        if (session.contactId) {
          clearDisconnectTimer(session.contactId);
          sessionsRef.current.set(session.contactId, session);
          setConnectionStatuses((prev) => ({ ...prev, [session.contactId!]: 'connected' }));
          setLastConnectedContactId(session.contactId);
          flushPendingMessages(session.contactId, dc);
        }
        setHandshakeStage('idle');
      };

      dc.onclose = () => {
        stopKeepalive();
        if (session.contactId) {
          clearDisconnectTimer(session.contactId);
          setConnectionStatuses((prev) => ({ ...prev, [session.contactId!]: 'disconnected' }));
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
            clearHandshakeTimer();
            clearDisconnectTimer(packet.fp);
            session.lastPongAt = Date.now();
            session.contactId = packet.fp;
            sessionsRef.current.set(packet.fp, session);
            if (pendingOfferSessionRef.current === session) {
              pendingOfferSessionRef.current = null;
            }
            upsertContact(packet.fp, packet.name, packet.words);
            setConnectionStatuses((prev) => ({ ...prev, [packet.fp]: 'connected' }));
            setLastConnectedContactId(packet.fp);
            setHandshakeStage('idle');
            flushPendingMessages(packet.fp, dc);
            return;
          }

          const cid = session.contactId;
          if (!cid) return;

          if (packet.type === 'msg') {
            playMessageChime();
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
            const transfer: IncomingTransfer = {
              contactId: cid,
              id: packet.id,
              kind: packet.kind,
              name: packet.name,
              mime: packet.mime,
              size: packet.size,
              totalChunks: Math.max(1, packet.totalChunks),
              receivedChunks: 0,
              chunks: new Array(Math.max(1, packet.totalChunks)),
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
            const transfer = incomingTransfersRef.current.get(packet.id);
            if (!transfer) return;
            if (transfer.chunks[packet.index] === undefined) {
              transfer.chunks[packet.index] = packet.data;
              transfer.receivedChunks += 1;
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
            const transfer = incomingTransfersRef.current.get(packet.id);
            if (!transfer) return;
            incomingTransfersRef.current.delete(packet.id);

            const parts: BlobPart[] = [];
            for (let i = 0; i < transfer.totalChunks; i++) {
              const b64 = transfer.chunks[i];
              if (!b64) continue;
              const arr = base64ToUint8Array(b64);
              parts.push(arr.buffer.slice(arr.byteOffset, arr.byteOffset + arr.byteLength) as ArrayBuffer);
            }
            const blob = new Blob(parts, { type: transfer.mime });
            const dataUrl = await blobToDataUrl(blob);

            playMessageChime();
            setMessagesByContact((prev) => {
              const list = prev[cid] || [];
              return {
                ...prev,
                [cid]: list.map((m) =>
                  m.id === packet.id
                    ? { ...m, mediaDataUrl: dataUrl, status: 'delivered', transferProgress: 100 }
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
    [appendMessage, clearDisconnectTimer, clearHandshakeTimer, finishCallLocally, flushPendingMessages, upsertContact]
  );

  const wirePeerConnection = useCallback(
    (pc: RTCPeerConnection, knownContactId?: string): PeerSession => {
      const session: PeerSession = {
        pc,
        dc: null,
        remoteStream: new MediaStream(),
        contactId: knownContactId,
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && session.dc && session.dc.readyState === 'open') {
          const pkt: DataPacket = { type: 'ice', candidate: ev.candidate.toJSON() };
          session.dc.send(JSON.stringify(pkt));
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
        if (pc.connectionState === 'connected') {
          clearDisconnectTimer(cid);
          setConnectionStatuses((prev) => ({ ...prev, [cid]: 'connected' }));
        } else if (pc.connectionState === 'connecting') {
          setConnectionStatuses((prev) => ({ ...prev, [cid]: 'connecting' }));
        } else if (pc.connectionState === 'disconnected') {
          // Allow a brief grace period for mobile Wi-Fi/LTE handoff before ending call
          if (!disconnectTimersRef.current.has(cid)) {
            const timer = window.setTimeout(() => {
              disconnectTimersRef.current.delete(cid);
              if (pc.connectionState !== 'connected') {
                setConnectionStatuses((prev) => ({ ...prev, [cid]: 'disconnected' }));
                if (activeCallRef.current?.contactId === cid) {
                  finishCallLocally('ended');
                }
              }
            }, 6000);
            disconnectTimersRef.current.set(cid, timer);
          }
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          clearDisconnectTimer(cid);
          setConnectionStatuses((prev) => ({ ...prev, [cid]: 'disconnected' }));
          if (activeCallRef.current?.contactId === cid) {
            finishCallLocally('ended');
          }
        }
      };

      return session;
    },
    [clearDisconnectTimer, finishCallLocally]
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

      const pc = new RTCPeerConnection(getIceConfig(networkMode, turnConfig));
      const session = wirePeerConnection(pc);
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

        const pc = new RTCPeerConnection(getIceConfig(networkMode, turnConfig));
        const session = wirePeerConnection(pc, offerData.fp);
        sessionsRef.current.set(offerData.fp, session);
        upsertContact(offerData.fp, offerData.name, offerData.words);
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

        session.contactId = answerData.fp;
        sessionsRef.current.set(answerData.fp, session);
        upsertContact(answerData.fp, answerData.name, answerData.words);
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

  const resetHandshake = useCallback(() => {
    clearHandshakeTimer();
    if (pendingOfferSessionRef.current) {
      pendingOfferSessionRef.current.pc.close();
      pendingOfferSessionRef.current = null;
    }
    setOfferToken('');
    setAnswerToken('');
    setHandshakeError('');
    setHandshakeStage('idle');
  }, [clearHandshakeTimer]);

  const sendMessage = useCallback(
    (contactId: string, text: string) => {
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
      };
      appendMessage(contactId, msg, false);

      if (session?.dc?.readyState === 'open') {
        const pkt: DataPacket = { type: 'msg', id, text: clean, ts };
        session.dc.send(JSON.stringify(pkt));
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
        video: mode === 'video' ? { facingMode: 'user' } : false,
      });

      localStreamRef.current = stream;
      setLocalStream(stream);

      stream.getTracks().forEach((track) => {
        session.pc.addTrack(track, stream);
      });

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
        video: cur.mode === 'video' ? { facingMode: 'user' } : false,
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
        video: { facingMode: { exact: nextFacing } },
        audio: false,
      }).catch(() =>
        navigator.mediaDevices.getUserMedia({
          video: { facingMode: nextFacing },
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
    const nextName = name.trim() || 'Мой телефон';
    setIdentity((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, displayName: nextName };
      sessionsRef.current.forEach((session) => {
        if (session.dc?.readyState === 'open') {
          const hello: DataPacket = {
            type: 'hello',
            fp: updated.fingerprint,
            name: updated.displayName,
            words: updated.safetyWords,
          };
          session.dc.send(JSON.stringify(hello));
        }
      });
      return updated;
    });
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

      const prepared =
        kind === 'image'
          ? await compressImageIfNeeded(file)
          : { blob: file, name: file.name || 'file', mime: file.type || 'application/octet-stream' };

      if (prepared.blob.size > MAX_FILE_SIZE_BYTES) {
        throw new Error('Файл больше 15 МБ — уменьшите размер для прямой передачи.');
      }

      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const ts = Date.now();
      const buffer = await prepared.blob.arrayBuffer();
      const totalChunks = Math.max(1, Math.ceil(buffer.byteLength / CHUNK_SIZE_BYTES));
      const dataUrl = await blobToDataUrl(prepared.blob);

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
          mediaDataUrl: dataUrl,
          callDurationSec: durationSec,
          transferProgress: 0,
        },
        false
      );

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

        // Wait if SCTP send buffer exceeds 512 KB to avoid dropping packets on mobile networks
        if (dc.bufferedAmount > 512 * 1024) {
          await new Promise<void>((resolve) => {
            const check = () => {
              if (dc.readyState !== 'open' || dc.bufferedAmount <= 128 * 1024) {
                resolve();
              } else {
                window.setTimeout(check, 25);
              }
            };
            check();
          });
        }

        const slice = buffer.slice(i * CHUNK_SIZE_BYTES, (i + 1) * CHUNK_SIZE_BYTES);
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
      }

      if (dc.readyState === 'open') {
        dc.send(JSON.stringify({ type: 'file-end', id } satisfies DataPacket));
      }

      setMessagesByContact((prev) => {
        const list = prev[contactId] || [];
        return {
          ...prev,
          [contactId]: list.map((m) =>
            m.id === id ? { ...m, status: 'sent', transferProgress: 100 } : m
          ),
        };
      });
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

  return {
    identity,
    contacts,
    messagesByContact,
    connectionStatuses,
    networkMode,
    setNetworkMode,
    turnConfig,
    setTurnConfig,
    handshakeStage,
    offerToken,
    answerToken,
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
    resetHandshake,
    sendMessage,
    sendFileMessage,
    startCall,
    acceptIncomingCall,
    endOrDeclineCall,
    toggleMute,
    toggleCamera,
    switchCamera,
    markContactRead,
    updateDisplayName,
    regenerateKeyPair,
    disconnectContact,
    deleteContact,
  };
}
