export interface Identity {
  fingerprint: string;
  safetyWords: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  contactId: string;
  sender: 'me' | 'peer';
  text: string;
  timestamp: number;
  status: 'sending' | 'sent' | 'delivered';
  kind?: 'text' | 'call-log';
  callDurationSec?: number;
  callMode?: 'audio' | 'video';
}

export interface Contact {
  id: string;
  fingerprint: string;
  safetyWords: string;
  displayName: string;
  lastMessage?: string;
  lastTimestamp?: number;
  unreadCount: number;
  addedAt: number;
}

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected';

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
  sdp: string;
  ice: string[];
}
