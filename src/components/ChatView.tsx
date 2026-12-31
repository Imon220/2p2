import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mic,
  Paperclip,
  Phone,
  QrCode,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Square,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  ConnectionPhase,
  ConnectionStatus,
  Contact,
  PeerPresence,
  PeerRouteProfile,
} from '../types';
import { formatFileSize } from '../utils/mediaTransfer';

interface ChatViewProps {
  contact: Contact;
  messages: ChatMessage[];
  status: ConnectionStatus;
  phase: ConnectionPhase;
  presence?: PeerPresence;
  routeProfile?: PeerRouteProfile;
  lastSeenAt?: number;
  relayEnabled: boolean;
  connectedRelayCount: number;
  totalRelayCount: number;
  externalCallError?: string;
  onDismissCallError?: () => void;
  onBack: () => void;
  onSendMessage: (text: string) => void;
  onSendFile: (
    file: File,
    kindOverride?: 'image' | 'file' | 'audio',
    durationSec?: number
  ) => Promise<void>;
  onStartCall: (mode: 'audio' | 'video') => Promise<void> | void;
  onReconnect: () => void;
  onOpenConnect: () => void;
  onOpenSettings: () => void;
  onDeleteContact: () => void;
}

function getSupportedAudioMime(): string {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  if (typeof MediaRecorder === 'undefined') return '';
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function getDateLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (day === today) return 'Сегодня';
  if (day === today - 86_400_000) return 'Вчера';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

function formatLastSeen(ts?: number): string {
  if (!ts) return '';
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return 'только что';
  const d = new Date(ts);
  const now = new Date();
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `в сети в ${time}`;
  return `${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })} в ${time}`;
}

export const ChatView: React.FC<ChatViewProps> = ({
  contact,
  messages,
  status,
  phase,
  presence = 'offline',
  routeProfile,
  lastSeenAt,
  relayEnabled,
  connectedRelayCount,
  totalRelayCount,
  externalCallError,
  onDismissCallError,
  onBack,
  onSendMessage,
  onSendFile,
  onStartCall,
  onReconnect,
  onOpenConnect,
  onOpenSettings,
  onDeleteContact,
}) => {
  const [draft, setDraft] = useState('');
  const [showKeyInfo, setShowKeyInfo] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [callError, setCallError] = useState('');
  const [callStarting, setCallStarting] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; name: string } | null>(null);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordStartRef = useRef<number>(0);
  const recordTimerRef = useRef<number | null>(null);
  const cancelRecordRef = useRef(false);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const rawFileInputRef = useRef<HTMLInputElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        cancelRecordRef.current = true;
        recorderRef.current.stop();
      }
      if (recordStreamRef.current) {
        recordStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const isConnected = status === 'connected';

  const transportLabel = useMemo(() => {
    switch (routeProfile?.lastTransport) {
      case 'host':
        return 'Wi-Fi';
      case 'srflx':
      case 'prflx':
        return 'P2P';
      case 'relay':
        return 'TURN';
      default:
        return '';
    }
  }, [routeProfile?.lastTransport]);

  const headerSubtitle = useMemo(() => {
    if (isConnected) {
      const rtt = routeProfile?.lastRttMs ? ` · ${routeProfile.lastRttMs} мс` : '';
      return `в сети${transportLabel ? ` · ${transportLabel}` : ''}${rtt}`;
    }
    if (!contact.relaySecret) return 'нужен разовый QR';
    if (!relayEnabled) return 'автопоиск выключен';
    if (connectedRelayCount === 0) return 'подключение к сети...';
    if (phase === 'handshaking' || presence === 'relay') return 'в сети · установка связи...';
    if (phase === 'ice-failed') return 'ограничение сети (NAT)';
    if (status === 'connecting' || phase === 'searching') return 'поиск собеседника...';
    const seen = formatLastSeen(lastSeenAt || contact.lastTimestamp);
    return seen || 'не в сети';
  }, [connectedRelayCount, contact.lastTimestamp, contact.relaySecret, isConnected, lastSeenAt, phase, presence, relayEnabled, routeProfile?.lastRttMs, status, transportLabel]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    onSendMessage(draft);
    setDraft('');
  };

  const triggerCall = async (mode: 'audio' | 'video') => {
    if (callStarting) return;
    setCallStarting(true);
    setCallError('');
    onDismissCallError?.();
    try {
      await onStartCall(mode);
    } catch (err) {
      setCallError(
        err instanceof Error ? err.message : 'Нет доступа к микрофону или камере.'
      );
    } finally {
      setCallStarting(false);
    }
  };

  const handleFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
    asOriginalFile: boolean
  ) => {
    const input = e.target;
    const files = input.files ? Array.from(input.files) : [];
    setShowAttachMenu(false);
    if (files.length === 0) return;
    setCallError('');
    try {
      for (const file of files) {
        await onSendFile(file, asOriginalFile ? 'file' : 'image');
      }
    } catch (err) {
      setCallError(err instanceof Error ? err.message : 'Не удалось отправить файл.');
    } finally {
      input.value = '';
    }
  };

  const cleanupRecording = () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recordStreamRef.current) {
      recordStreamRef.current.getTracks().forEach((t) => t.stop());
      recordStreamRef.current = null;
    }
    recorderRef.current = null;
    setIsRecording(false);
    setRecordSec(0);
  };

  const startRecording = async () => {
    if (!isConnected || isRecording) return;
    setCallError('');
    if (typeof MediaRecorder === 'undefined') {
      setCallError('Браузер не поддерживает запись голосовых сообщений.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      recordStreamRef.current = stream;
      const mimeType = getSupportedAudioMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recordChunksRef.current = [];
      cancelRecordRef.current = false;
      recordStartRef.current = Date.now();
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const shouldSend = !cancelRecordRef.current;
        const durationSec = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const ext = finalMime.includes('mp4') ? 'm4a' : finalMime.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(recordChunksRef.current, { type: finalMime });
        cleanupRecording();

        if (shouldSend && blob.size > 200) {
          const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: finalMime });
          try {
            await onSendFile(file, 'audio', durationSec);
          } catch (err) {
            setCallError(err instanceof Error ? err.message : 'Не удалось отправить голосовое.');
          }
        }
      };

      recorder.start();
      setIsRecording(true);
      setRecordSec(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSec(Math.floor((Date.now() - recordStartRef.current) / 1000));
      }, 250);
    } catch {
      cleanupRecording();
      setCallError('Нет доступа к микрофону для записи голосового сообщения.');
    }
  };

  const stopRecording = (cancel: boolean) => {
    cancelRecordRef.current = cancel;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      cleanupRecording();
    }
  };

  const renderStatusIcon = (m: ChatMessage) => {
    if (m.sender !== 'me') return null;
    if (m.status === 'delivered') return <CheckCheck className="h-3.5 w-3.5" />;
    if (m.status === 'sent') return <Check className="h-3.5 w-3.5 opacity-85" />;
    return (
      <span title="Отправится при подключении">
        <Clock className="h-3 w-3 opacity-75" />
      </span>
    );
  };

  const renderOfflineStrip = () => {
    if (isConnected) return null;

    if (!contact.relaySecret) {
      return (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-200/80 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/35 dark:text-amber-200">
          <span className="leading-snug">
            Контакт добавлен по старому QR. Обновите код один раз для авто-связи.
          </span>
          <button
            type="button"
            onClick={onOpenConnect}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-xl bg-amber-900 px-3 py-1.5 font-semibold text-white hover:bg-amber-800 dark:bg-amber-600 dark:hover:bg-amber-500 whitespace-nowrap"
          >
            <QrCode className="h-3.5 w-3.5" />
            <span>QR</span>
          </button>
        </div>
      );
    }

    if (!relayEnabled) {
      return (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <span className="leading-snug">Авто-подключение выключено (режим без интернета).</span>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Settings className="h-3.5 w-3.5" />
            <span>Настройки</span>
          </button>
        </div>
      );
    }

    if (connectedRelayCount === 0) {
      return (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-rose-200/80 bg-rose-50 px-4 py-2.5 text-xs text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="leading-snug">
              Нет связи с серверами поиска (0/{totalRelayCount}). Проверьте интернет или VPN.
            </span>
          </div>
          <button
            type="button"
            onClick={onReconnect}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-xl bg-rose-700 px-3 py-1.5 font-semibold text-white hover:bg-rose-600 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Повторить</span>
          </button>
        </div>
      );
    }

    if (phase === 'ice-failed') {
      return (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-200/80 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-900/40 dark:bg-amber-950/35 dark:text-amber-200">
          <span className="leading-snug flex-1 min-w-[200px]">
            Собеседник ответил, но мобильная сеть блокирует прямую связь. Попробуйте одну Wi-Fi сеть или укажите TURN-сервер.
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-amber-300 bg-white px-2.5 py-1.5 font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200 whitespace-nowrap"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>TURN</span>
            </button>
            <button
              type="button"
              onClick={onReconnect}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-amber-900 px-3 py-1.5 font-semibold text-white hover:bg-amber-800 dark:bg-amber-600 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Ещё раз</span>
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-4 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/95 dark:text-slate-300">
        <div className="flex items-center gap-2 min-w-0">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-teal-600 dark:text-teal-400" />
          <span className="truncate">
            {phase === 'handshaking'
              ? 'Собеседник найден — устанавливаем прямой канал...'
              : `Ждём собеседника в приложении (сеть ${connectedRelayCount}/${totalRelayCount})`}
          </span>
        </div>
        <button
          type="button"
          onClick={onReconnect}
          className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-1.5 font-semibold text-slate-800 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Найти</span>
        </button>
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col chat-wallpaper">
      {/* Messenger Top Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/90 bg-white/95 px-2.5 py-2 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onBack}
            aria-label="Назад к чатам"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setConfirmDelete(false);
              setShowKeyInfo(true);
            }}
            className="flex min-w-0 items-center gap-3 rounded-xl px-1.5 py-1 text-left transition hover:bg-slate-100/80 dark:hover:bg-slate-800/70"
          >
            <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-teal-600 to-teal-800 text-xs font-bold text-white shadow-sm">
              {Array.from(contact.displayName).slice(0, 2).join('').toUpperCase()}
              {isConnected && (
                <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-500 dark:border-slate-900" />
              )}
              {!isConnected && presence === 'relay' && (
                <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-sky-500 animate-pulse dark:border-slate-900" />
              )}
            </div>
            <div className="min-w-0">
              <p className="truncate text-[15px] font-semibold leading-tight text-slate-900 dark:text-slate-100">
                {contact.displayName}
              </p>
              <p
                className={`truncate text-xs leading-tight mt-0.5 ${
                  isConnected
                    ? 'font-medium text-emerald-600 dark:text-emerald-400'
                    : phase === 'ice-failed'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {headerSubtitle}
              </p>
            </div>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => triggerCall('audio')}
            disabled={!isConnected || callStarting}
            aria-label="Аудиозвонок"
            title={isConnected ? 'Аудиозвонок' : 'Доступно после подключения'}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-700 transition hover:bg-slate-100 disabled:opacity-30 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Phone className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => triggerCall('video')}
            disabled={!isConnected || callStarting}
            aria-label="Видеозвонок"
            title={isConnected ? 'Видеозвонок' : 'Доступно после подключения'}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-700 transition hover:bg-slate-100 disabled:opacity-30 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Video className="h-5 w-5" />
          </button>
        </div>
      </header>

      {renderOfflineStrip()}

      {(callError || externalCallError) && (
        <div className="flex shrink-0 items-center justify-between gap-2 bg-rose-50 px-4 py-2 text-xs text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 border-b border-rose-200/70 dark:border-rose-900/40">
          <span>{callError || externalCallError}</span>
          <button
            type="button"
            onClick={() => {
              setCallError('');
              onDismissCallError?.();
            }}
            aria-label="Скрыть ошибку"
            className="shrink-0 rounded-full p-1 hover:bg-rose-100 dark:hover:bg-rose-900/40"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 space-y-1.5">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center px-6 py-12">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white shadow-sm dark:bg-slate-900">
              <ShieldCheck className="h-8 w-8 text-teal-700 dark:text-teal-400" />
            </div>
            <p className="mt-4 text-sm font-semibold text-slate-900 dark:text-slate-100">
              Личный чат с {contact.displayName}
            </p>
            <p className="mt-1.5 max-w-xs text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Сообщения, фото, файлы, голосовые и звонки передаются напрямую между вашими телефонами и защищены сквозным шифрованием.
            </p>
          </div>
        ) : (
          messages.map((m, idx) => {
            const prev = idx > 0 ? messages[idx - 1] : null;
            const dateLabel = getDateLabel(m.timestamp);
            const showDate = !prev || getDateLabel(prev.timestamp) !== dateLabel;

            const isMe = m.sender === 'me';
            const sameSenderAsPrev =
              prev && !showDate && prev.kind !== 'call-log' && m.kind !== 'call-log' && prev.sender === m.sender;

            if (m.kind === 'call-log') {
              return (
                <React.Fragment key={m.id}>
                  {showDate && (
                    <div className="flex justify-center py-2">
                      <span className="rounded-full bg-slate-900/10 px-3 py-1 text-[11px] font-medium text-slate-700 dark:bg-white/10 dark:text-slate-300">
                        {dateLabel}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-center py-1.5">
                    <div className="inline-flex items-center gap-2 rounded-full bg-white/85 px-3 py-1 text-xs text-slate-600 shadow-sm dark:bg-slate-900/85 dark:text-slate-300">
                      {m.callMode === 'video' ? (
                        <Video className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                      ) : (
                        <Phone className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                      )}
                      <span>{m.text}</span>
                      <span className="text-slate-400 tabular-nums">
                        {new Date(m.timestamp).toLocaleTimeString('ru-RU', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  </div>
                </React.Fragment>
              );
            }

            const timeLabel = new Date(m.timestamp).toLocaleTimeString('ru-RU', {
              hour: '2-digit',
              minute: '2-digit',
            });
            const isTransferring =
              typeof m.transferProgress === 'number' && m.transferProgress < 100;

            return (
              <React.Fragment key={m.id}>
                {showDate && (
                  <div className="flex justify-center py-2">
                    <span className="rounded-full bg-slate-900/10 px-3 py-1 text-[11px] font-medium text-slate-700 dark:bg-white/10 dark:text-slate-300">
                      {dateLabel}
                    </span>
                  </div>
                )}
                <div
                  className={`flex ${isMe ? 'justify-end' : 'justify-start'} ${
                    sameSenderAsPrev ? 'mt-0.5' : 'mt-2'
                  }`}
                >
                  <div
                    className={`max-w-[82%] sm:max-w-[68%] rounded-2xl px-3 py-2 text-[14.5px] leading-snug shadow-sm ${
                      isMe
                        ? 'rounded-br-sm bg-teal-700 text-white dark:bg-teal-700'
                        : 'rounded-bl-sm bg-white text-slate-900 dark:bg-slate-800/95 dark:text-slate-100'
                    }`}
                  >
                    {/* Image bubble (original uncompressed) */}
                    {m.kind === 'image' && (
                      <div className="space-y-1.5">
                        {m.mediaDataUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxImage({
                                src: m.mediaDataUrl!,
                                name: m.mediaName || 'photo',
                              })
                            }
                            className="block overflow-hidden rounded-xl"
                          >
                            <img
                              src={m.mediaDataUrl}
                              alt={m.mediaName || 'Фото'}
                              className="max-h-72 w-auto max-w-full rounded-xl object-cover"
                            />
                          </button>
                        ) : (
                          <div
                            className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs ${
                              isMe ? 'bg-teal-800/60' : 'bg-slate-100 dark:bg-slate-700'
                            }`}
                          >
                            <FileText className="h-4 w-4 shrink-0" />
                            <span>
                              {isTransferring
                                ? `Передача оригинала: ${m.transferProgress}%`
                                : 'Фото было доступно до перезагрузки'}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2 text-[11px] opacity-85">
                          <span className="truncate">
                            {m.mediaName ? `${m.mediaName} · ` : ''}
                            {formatFileSize(m.mediaSize)}
                          </span>
                          {m.mediaDataUrl && (
                            <a
                              href={m.mediaDataUrl}
                              download={m.mediaName || 'photo'}
                              aria-label="Скачать оригинал"
                              className="inline-flex shrink-0 items-center gap-1 underline-offset-2 hover:underline"
                            >
                              <Download className="h-3 w-3" />
                              <span>Оригинал</span>
                            </a>
                          )}
                        </div>
                        {isTransferring && (
                          <div className="h-1 w-full overflow-hidden rounded-full bg-black/20">
                            <div
                              className="h-full bg-white/90 transition-all"
                              style={{ width: `${m.transferProgress}%` }}
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {/* Voice message bubble */}
                    {m.kind === 'audio' && (
                      <div className="min-w-[210px] sm:min-w-[240px] space-y-1.5">
                        {m.mediaDataUrl ? (
                          <audio controls preload="metadata" src={m.mediaDataUrl} className="h-9 w-full" />
                        ) : (
                          <p className="text-xs opacity-85">
                            {isTransferring
                              ? `Передача голосового: ${m.transferProgress}%`
                              : 'Голосовое было доступно до перезагрузки'}
                          </p>
                        )}
                        {m.callDurationSec !== undefined && (
                          <p
                            className={`text-[11px] tabular-nums ${
                              isMe ? 'text-teal-100/85' : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {Math.floor(m.callDurationSec / 60)}:
                            {String(m.callDurationSec % 60).padStart(2, '0')} · {formatFileSize(m.mediaSize)}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Whole file bubble (manager mode — zero compression) */}
                    {m.kind === 'file' && (
                      <div className="min-w-[210px] space-y-1.5 py-0.5">
                        <div className="flex items-center gap-3">
                          {m.mediaDataUrl && m.mediaMime?.startsWith('image/') ? (
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxImage({
                                  src: m.mediaDataUrl!,
                                  name: m.mediaName || 'file',
                                })
                              }
                              className="h-11 w-11 shrink-0 overflow-hidden rounded-xl ring-1 ring-black/10"
                              title="Открыть предпросмотр"
                            >
                              <img
                                src={m.mediaDataUrl}
                                alt={m.mediaName || 'Файл'}
                                className="h-full w-full object-cover"
                              />
                            </button>
                          ) : (
                            <div
                              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                                isMe
                                  ? 'bg-teal-800/70'
                                  : 'bg-teal-50 text-teal-700 dark:bg-slate-700 dark:text-teal-300'
                              }`}
                            >
                              <FileText className="h-5 w-5" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold">
                              {m.mediaName || m.text}
                            </p>
                            <p
                              className={`text-[11px] tabular-nums ${
                                isMe ? 'text-teal-100/85' : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {formatFileSize(m.mediaSize)} · без сжатия
                              {isTransferring ? ` · ${m.transferProgress}%` : ''}
                            </p>
                          </div>
                          {m.mediaDataUrl && (
                            <a
                              href={m.mediaDataUrl}
                              download={m.mediaName || 'file'}
                              aria-label="Скачать файл"
                              className={`flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-full transition ${
                                isMe
                                  ? 'bg-teal-800/70 text-white hover:bg-teal-900'
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200'
                              }`}
                            >
                              <Download className="h-4 w-4" />
                            </a>
                          )}
                        </div>
                        {isTransferring && (
                          <div className="h-1 w-full overflow-hidden rounded-full bg-black/20">
                            <div
                              className="h-full bg-white/90 transition-all"
                              style={{ width: `${m.transferProgress}%` }}
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {/* Plain text bubble */}
                    {(!m.kind || m.kind === 'text') && (
                      <p className="whitespace-pre-wrap break-words">{m.text}</p>
                    )}

                    <div
                      className={`mt-1 flex items-center justify-end gap-1 text-[10.5px] tabular-nums ${
                        isMe ? 'text-teal-100/85' : 'text-slate-400 dark:text-slate-400'
                      }`}
                    >
                      <span>{timeLabel}</span>
                      {renderStatusIcon(m)}
                    </div>
                  </div>
                </div>
              </React.Fragment>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {/* Messenger Composer Bar */}
      <form
        onSubmit={handleSubmit}
        className="relative flex shrink-0 items-center gap-2 border-t border-slate-200/90 bg-white px-2.5 py-2 pb-safe dark:border-slate-800 dark:bg-slate-900"
      >
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => handleFileChange(e, false)}
          className="hidden"
        />
        <input
          ref={rawFileInputRef}
          type="file"
          multiple
          onChange={(e) => handleFileChange(e, true)}
          className="hidden"
        />

        {showAttachMenu && (
          <>
            <div
              className="fixed inset-0 z-20"
              onClick={() => setShowAttachMenu(false)}
            />
            <div className="absolute bottom-[calc(100%+8px)] left-2.5 z-30 w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  rawFileInputRef.current?.click();
                }}
                className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                <FileText className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <div>
                  <p className="leading-tight">Выбрать файлы (менеджер)</p>
                  <p className="text-[11px] font-normal text-slate-500 dark:text-slate-400">Целиком без сжатия · до 100 МБ</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  photoInputRef.current?.click();
                }}
                className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                <ImageIcon className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <div>
                  <p className="leading-tight">Фото из галереи (оригинал)</p>
                  <p className="text-[11px] font-normal text-slate-500 dark:text-slate-400">Без сжатия, с показом в чате</p>
                </div>
              </button>
            </div>
          </>
        )}

        {isRecording ? (
          <>
            <button
              type="button"
              onClick={() => stopRecording(true)}
              aria-label="Отменить запись"
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/30"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 rounded-full bg-rose-50 px-4 text-sm font-medium text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-600 animate-pulse" />
              <span className="tabular-nums">
                Запись {Math.floor(recordSec / 60)}:{String(recordSec % 60).padStart(2, '0')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => stopRecording(false)}
              aria-label="Отправить голосовое"
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full bg-teal-700 text-white shadow-sm transition hover:bg-teal-600 active:scale-95"
            >
              <Square className="h-4 w-4 fill-current" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={!isConnected}
              onClick={() => setShowAttachMenu((v) => !v)}
              aria-label="Прикрепить фото или файл"
              title={isConnected ? 'Прикрепить фото или файл без сжатия' : 'Доступно после подключения'}
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full text-slate-600 transition hover:bg-slate-100 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Paperclip className="h-5 w-5" />
            </button>

            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={isConnected ? 'Сообщение' : 'Сообщение (уйдёт при входе)...'}
              className="min-h-[44px] min-w-0 flex-1 rounded-full border border-slate-200 bg-slate-100/90 px-4 py-2 text-[14.5px] text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-950"
            />

            {draft.trim() ? (
              <button
                type="submit"
                aria-label="Отправить"
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full bg-teal-700 text-white shadow-sm transition hover:bg-teal-600 active:scale-95"
              >
                <Send className="h-4 w-4 translate-x-[1px]" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!isConnected}
                onClick={startRecording}
                aria-label="Голосовое сообщение"
                title={isConnected ? 'Голосовое сообщение' : 'Доступно после подключения'}
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full bg-teal-700 text-white shadow-sm transition hover:bg-teal-600 active:scale-95 disabled:opacity-30"
              >
                <Mic className="h-5 w-5" />
              </button>
            )}
          </>
        )}
      </form>

      {/* Lightbox for full-size images */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          onClick={() => setLightboxImage(null)}
        >
          <div className="mb-3 flex w-full max-w-3xl items-center justify-between gap-3">
            <span className="truncate text-sm text-white/90">{lightboxImage.name}</span>
            <div className="flex items-center gap-2">
              <a
                href={lightboxImage.src}
                download={lightboxImage.name}
                onClick={(e) => e.stopPropagation()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-white/25"
              >
                <Download className="h-4 w-4" />
                <span>Скачать</span>
              </a>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Закрыть"
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
          <img
            src={lightboxImage.src}
            alt={lightboxImage.name}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-full rounded-2xl object-contain"
          />
        </div>
      )}

      {/* Contact Info Bottom Sheet / Modal */}
      {showKeyInfo && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowKeyInfo(false)}
        >
          <div
            className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl border border-slate-200 bg-white p-5 pb-safe shadow-xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                О собеседнике
              </h3>
              <button
                type="button"
                onClick={() => setShowKeyInfo(false)}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex flex-col items-center text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-teal-600 to-teal-800 text-lg font-bold text-white shadow-sm">
                {Array.from(contact.displayName).slice(0, 2).join('').toUpperCase()}
              </div>
              <p className="mt-3 text-lg font-bold text-slate-900 dark:text-white">
                {contact.displayName}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">{headerSubtitle}</p>
            </div>

            <div className="mt-5 space-y-3 rounded-2xl bg-slate-50 p-3.5 text-sm dark:bg-slate-800/70">
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Отпечаток ключа</p>
                <p className="font-mono text-xs font-medium text-teal-700 dark:text-teal-400">
                  {contact.fingerprint}
                </p>
              </div>
              {contact.safetyWords && (
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Контрольные слова</p>
                  <p className="font-mono text-xs text-slate-800 dark:text-slate-200">
                    {contact.safetyWords}
                  </p>
                </div>
              )}
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Авто-подключение</p>
                <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  {contact.relaySecret ? 'Включено (Nostr E2EE)' : 'Нет — обновите QR один раз'}
                </p>
              </div>
              {routeProfile && routeProfile.successCount > 0 && (
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Запомненный маршрут
                  </p>
                  <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    {transportLabel || 'Прямой P2P'}
                    {routeProfile.lastRttMs ? ` · ${routeProfile.lastRttMs} мс` : ''}
                    {` · подключений: ${routeProfile.successCount}`}
                    {routeProfile.preferredPolicy === 'relay' ? ' (приоритет TURN)' : ''}
                  </p>
                </div>
              )}
            </div>

            <div className="mt-4 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setShowKeyInfo(false);
                  onOpenConnect();
                }}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 text-xs font-semibold text-white hover:bg-teal-600"
              >
                <QrCode className="h-4 w-4" />
                <span>Переподключить по QR</span>
              </button>

              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-rose-200 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900/50 dark:text-rose-400 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Удалить чат</span>
                </button>
              ) : (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="min-h-[44px] flex-1 rounded-2xl border border-slate-200 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
                  >
                    Отмена
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowKeyInfo(false);
                      setConfirmDelete(false);
                      onDeleteContact();
                    }}
                    className="min-h-[44px] flex-1 rounded-2xl bg-rose-600 text-xs font-semibold text-white hover:bg-rose-500"
                  >
                    Удалить
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
