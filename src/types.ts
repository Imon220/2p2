export interface Identity {
  fingerprint: string;
  safetyWords: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: number;
}

export interface ReplyQuote {
  id: string;
  sender: 'me' | 'peer';
  text: string;
  kind?: ChatMessage['kind'];
}

export interface ChatMessage {
  id: string;
  contactId: string;
  sender: 'me' | 'peer';
  text: string;
  timestamp: number;
  status: 'sending' | 'sent' | 'delivered';
  kind?: 'text' | 'call-log' | 'image' | 'file' | 'audio';
  callDurationSec?: number;
  callMode?: 'audio' | 'video';
  mediaName?: string;
  mediaMime?: string;
  mediaSize?: number;
  mediaDataUrl?: string;
  transferProgress?: number;
  replyTo?: ReplyQuote;
}

export interface TurnConfig {
  enabled: boolean;
  urls: string;
  username: string;
  credential: string;
}

export interface RelayConfig {
  enabled: boolean;
  relays: string;
}

export interface Contact {
  id: string;
  fingerprint: string;
  safetyWords: string;
  displayName: string;
  publicKeyJwk?: JsonWebKey;
  verified?: boolean;
  nameLocked?: boolean;
  relaySecret?: string;
  lastMessage?: string;
  lastTimestamp?: number;
  unreadCount: number;
  addedAt: number;
}

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected';

export type ConnectionPhase =
  | 'idle'
  | 'relay-connecting'
  | 'searching'
  | 'handshaking'
  | 'ice-failed'
  | 'connected';

export type PeerPresence = 'p2p' | 'relay' | 'offline';

export type TransportType = 'host' | 'srflx' | 'prflx' | 'relay' | 'unknown';

export interface PeerRouteProfile {
  lastTransport?: TransportType;
  lastRttMs?: number;
  lastSuccessAt?: number;
  successCount: number;
  directFailStreak: number;
  preferredPolicy?: 'all' | 'relay';
}

export type NetworkMode = 'internet' | 'local-only';

export type HandshakeStage =
  | 'idle'
  | 'generating-offer'
  | 'offer-ready'
  | 'generating-answer'
  | 'answer-ready'
  | 'connecting';

export interface ActiveCall {
  callId: string;
  contactId: string;
  direction: 'outgoing' | 'incoming';
  mode: 'audio' | 'video';
  status: 'ringing' | 'active';
  startedAt?: number;
  isMuted: boolean;
  isCameraOff: boolean;
  cameraFacing?: 'user' | 'environment';
}

export interface HandshakePayload {
  v: 1;
  t: 'offer' | 'answer';
  name: string;
  fp: string;
  words: string;
  secret?: string;
  sdp: string;
  ice: string[];
}

export interface InvitePayload {
  v: 1;
  t: 'invite';
  name: string;
  fp: string;
  words: string;
  secret: string;
}
