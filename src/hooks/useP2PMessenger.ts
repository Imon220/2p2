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
} from '../types';
import {
  decodeHandshakePayload,
  encodeHandshakePayload,
  generateIdentity,
} from '../utils/cryptoIdentity';
import { playMessageChime, startRingtone, stopRingtone } from '../utils/ringtone';

const STORAGE_IDENTITY = 'klyuch_identity_v1';
const STORAGE_CONTACTS = 'klyuch_contacts_v1';
const STORAGE_MESSAGES = 'klyuch_messages_v1';
const STORAGE_NET_MODE = 'klyuch_network_mode_v1';

type DataPacket =
  | { type: 'hello'; fp: string; name: string; words: string }
  | { type: 'msg'; id: string; text: string; ts: number }
  | { type: 'ack'; id: string }
  | { type: 'call-offer'; callId: string; sdp: string; mode: 'audio' | 'video' }
  | { type: 'call-answer'; callId: string; sdp: string }
  | { type: 'call-end'; callId: string; reason?: 'declined' | 'ended' }
  | { type: 'ice'; candidate: RTCIceCandidateInit };

interface PeerSession {
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  remoteStream: MediaStream;
  pendingOfferSdp?: string;
  contactId?: string;
}

function getIceConfig(mode: NetworkMode): RTCConfiguration {
  if (mode === 'local-only') {
    return { iceServers: [] };
  }
  return {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ],
  };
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
  const [connectionStatuses, setConnectionStatuses] = useState<Record<string, ConnectionStatus>>({});
  const [handshakeStage, setHandshakeStage] = useState<HandshakeStage>('idle');
  const [offerToken, setOfferToken] = useState<string>('');
  const [answerToken, setAnswerToken] = useState<string>('');
  const [handshakeError, setHandshakeError] = useState<string>('');
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [lastConnectedContactId, setLastConnectedContactId] = useState<string | null>(null);

  const sessionsRef = useRef<Map<string, PeerSession>>(new Map());
  const pendingOfferSessionRef = useRef<PeerSession | null>(null);
  const activeCallRef = useRef<ActiveCall | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const identityRef = useRef<Identity | null>(identity);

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
        localStorage.setItem(STORAGE_IDENTITY, JSON.stringify(created));
      });
    } else {
      localStorage.setItem(STORAGE_IDENTITY, JSON.stringify(identity));
    }
  }, [identity]);

  useEffect(() => {
    localStorage.setItem(STORAGE_CONTACTS, JSON.stringify(contacts));
  }, [contacts]);

  useEffect(() => {
    localStorage.setItem(STORAGE_MESSAGES, JSON.stringify(messagesByContact));
  }, [messagesByContact]);

  useEffect(() => {
    localStorage.setItem(STORAGE_NET_MODE, JSON.stringify(networkMode));
  }, [networkMode]);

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

  const wireDataChannel = useCallback(
    (session: PeerSession, dc: RTCDataChannel, knownContactId?: string) => {
      session.dc = dc;
      if (knownContactId) {
        session.contactId = knownContactId;
      }

      dc.onopen = () => {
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
          sessionsRef.current.set(session.contactId, session);
          setConnectionStatuses((prev) => ({ ...prev, [session.contactId!]: 'connected' }));
          setLastConnectedContactId(session.contactId);
        }
        setHandshakeStage('idle');
      };

      dc.onclose = () => {
        if (session.contactId) {
          setConnectionStatuses((prev) => ({ ...prev, [session.contactId!]: 'disconnected' }));
          if (activeCallRef.current?.contactId === session.contactId) {
            finishCallLocally('ended');
          }
        }
      };

      dc.onmessage = async (event) => {
        try {
          const packet = JSON.parse(event.data as string) as DataPacket;

          if (packet.type === 'hello') {
            session.contactId = packet.fp;
            sessionsRef.current.set(packet.fp, session);
            if (pendingOfferSessionRef.current === session) {
              pendingOfferSessionRef.current = null;
            }
            upsertContact(packet.fp, packet.name, packet.words);
            setConnectionStatuses((prev) => ({ ...prev, [packet.fp]: 'connected' }));
            setLastConnectedContactId(packet.fp);
            setHandshakeStage('idle');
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

          if (packet.type === 'ack') {
            setMessagesByContact((prev) => {
              const list = prev[cid] || [];
              return {
                ...prev,
                [cid]: list.map((m) => (m.id === packet.id ? { ...m, status: 'delivered' } : m)),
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
              await session.pc.setRemoteDescription({ type: 'answer', sdp: packet.sdp });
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
    [appendMessage, finishCallLocally, upsertContact]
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
        const stream = ev.streams?.[0] || session.remoteStream;
        if (!ev.streams?.[0]) {
          session.remoteStream.addTrack(ev.track);
        } else {
          session.remoteStream = stream;
        }
        setRemoteStream(new MediaStream(session.remoteStream.getTracks()));
      };

      pc.onconnectionstatechange = () => {
        const cid = session.contactId;
        if (!cid) return;
        if (pc.connectionState === 'connected') {
          setConnectionStatuses((prev) => ({ ...prev, [cid]: 'connected' }));
        } else if (pc.connectionState === 'connecting') {
          setConnectionStatuses((prev) => ({ ...prev, [cid]: 'connecting' }));
        } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          setConnectionStatuses((prev) => ({ ...prev, [cid]: 'disconnected' }));
          if (activeCallRef.current?.contactId === cid) {
            finishCallLocally('ended');
          }
        }
      };

      return session;
    },
    [finishCallLocally]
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

      const pc = new RTCPeerConnection(getIceConfig(networkMode));
      const session = wirePeerConnection(pc);
      pendingOfferSessionRef.current = session;

      const dc = pc.createDataChannel('klyuch', { ordered: true });
      wireDataChannel(session, dc);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const ice = await collectIceCandidates(pc);

      const payload: HandshakePayload = {
        v: 1,
        t: 'offer',
        name: me.displayName,
        fp: me.fingerprint,
        words: me.safetyWords,
        sdp: pc.localDescription?.sdp || offer.sdp || '',
        ice,
      };
      const encoded = await encodeHandshakePayload(payload);
      setOfferToken(encoded);
      setHandshakeStage('offer-ready');
    } catch (err) {
      setHandshakeStage('idle');
      setHandshakeError(err instanceof Error ? err.message : 'Не удалось создать QR-ключ.');
    }
  }, [networkMode, wireDataChannel, wirePeerConnection]);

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

        const pc = new RTCPeerConnection(getIceConfig(networkMode));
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
        const ice = await collectIceCandidates(pc);

        const payload: HandshakePayload = {
          v: 1,
          t: 'answer',
          name: me.displayName,
          fp: me.fingerprint,
          words: me.safetyWords,
          sdp: pc.localDescription?.sdp || answer.sdp || '',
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
    [networkMode, upsertContact, wireDataChannel, wirePeerConnection]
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
      } catch (err) {
        setHandshakeStage('offer-ready');
        setHandshakeError(err instanceof Error ? err.message : 'Не удалось применить ответный ключ.');
      }
    },
    [upsertContact]
  );

  const resetHandshake = useCallback(() => {
    if (pendingOfferSessionRef.current) {
      pendingOfferSessionRef.current.pc.close();
      pendingOfferSessionRef.current = null;
    }
    setOfferToken('');
    setAnswerToken('');
    setHandshakeError('');
    setHandshakeStage('idle');
  }, []);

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
      const session = sessionsRef.current.get(contactId);
      if (!session || session.dc?.readyState !== 'open') {
        throw new Error('Собеседник не подключён. Сначала установите прямое P2P-соединение.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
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
        audio: true,
        video: cur.mode === 'video' ? { facingMode: 'user' } : false,
      });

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
        prev ? { ...prev, status: 'active', startedAt: Date.now() } : null
      );
    } catch {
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

  const markContactRead = useCallback((contactId: string) => {
    setContacts((prev) =>
      prev.map((c) => (c.id === contactId && c.unreadCount > 0 ? { ...c, unreadCount: 0 } : c))
    );
  }, []);

  const updateDisplayName = useCallback((name: string) => {
    setIdentity((prev) => (prev ? { ...prev, displayName: name.trim() || 'Мой телефон' } : prev));
  }, []);

  const regenerateKeyPair = useCallback(async () => {
    const currentName = identityRef.current?.displayName || 'Мой телефон';
    const fresh = await generateIdentity(currentName);
    setIdentity(fresh);
  }, []);

  const disconnectContact = useCallback((contactId: string) => {
    const session = sessionsRef.current.get(contactId);
    if (session) {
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
    handshakeStage,
    offerToken,
    answerToken,
    handshakeError,
    activeCall,
    localStream,
    remoteStream,
    lastConnectedContactId,
    setLastConnectedContactId,
    createOfferQR,
    acceptOfferCreateAnswer,
    completeWithAnswer,
    resetHandshake,
    sendMessage,
    startCall,
    acceptIncomingCall,
    endOrDeclineCall,
    toggleMute,
    toggleCamera,
    markContactRead,
    updateDisplayName,
    regenerateKeyPair,
    disconnectContact,
    deleteContact,
  };
}
