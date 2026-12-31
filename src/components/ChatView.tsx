import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Download,
  FileText,
  Mic,
  Paperclip,
  Phone,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type { ChatMessage, ConnectionStatus, Contact } from '../types';
import { formatFileSize } from '../utils/mediaTransfer';

interface ChatViewProps {
  contact: Contact;
  messages: ChatMessage[];
  status: ConnectionStatus;
  relayEnabled: boolean;
  connectedRelayCount: number;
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

export const ChatView: React.FC<ChatViewProps> = ({
  contact,
  messages,
  status,
  relayEnabled,
  connectedRelayCount,
  externalCallError,
  onDismissCallError,
  onBack,
  onSendMessage,
  onSendFile,
  onStartCall,
  onReconnect,
  onOpenConnect,
  onDeleteContact,
}) => {
  const [draft, setDraft] = useState('');
  const [showKeyInfo, setShowKeyInfo] = useState(false);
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

  const fileInputRef = useRef<HTMLInputElement | null>(null);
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

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setCallError('');
    try {
      await onSendFile(file);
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

  const isConnected = status === 'connected';

  const renderStatusIcon = (m: ChatMessage) => {
    if (m.sender !== 'me') return null;
    if (m.status === 'delivered') return <CheckCheck className="h-3.5 w-3.5" />;
    if (m.status === 'sent') return <Check className="h-3.5 w-3.5 opacity-85" />;
    return (
      <span title="В очереди — отправится при подключении">
        <Clock className="h-3 w-3 opacity-75" />
      </span>
    );
  };

  return (
    <div className="flex h-full flex-col bg-slate-50 dark:bg-[#0B1016]">
      {/* Top Chat Header */}
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-3 py-2.5 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            aria-label="Назад к списку чатов"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => setShowKeyInfo(true)}
            className="flex min-w-0 items-center gap-3 rounded-xl px-1.5 py-1 text-left transition hover:bg-slate-100/80 dark:hover:bg-slate-800/70"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white">
              {Array.from(contact.displayName).slice(0, 2).join('').toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                {contact.displayName}
              </p>
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                {isConnected && (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                )}
                <span className="truncate">
                  {isConnected
                    ? 'Прямое P2P соединение'
                    : status === 'connecting'
                      ? 'Подключение...'
                      : contact.relaySecret && relayEnabled
                        ? 'Автопоиск через Nostr...'
                        : 'Не в сети · Нужен QR'}
                </span>
              </div>
            </div>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => triggerCall('audio')}
            disabled={!isConnected || callStarting}
            aria-label="Аудиозвонок"
            title={isConnected ? 'Аудиозвонок' : 'Сначала установите P2P-связь'}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-700 transition hover:bg-slate-100 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Phone className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => triggerCall('video')}
            disabled={!isConnected || callStarting}
            aria-label="Видеозвонок"
            title={isConnected ? 'Видеозвонок' : 'Сначала установите P2P-связь'}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-700 transition hover:bg-slate-100 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Video className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Reconnect prompt if offline */}
      {!isConnected && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-200/80 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-200">
          {contact.relaySecret && relayEnabled ? (
            <>
              <span className="leading-snug">
                Автопоиск собеседника через Nostr
                {connectedRelayCount > 0 ? ` (${connectedRelayCount} реле)` : '...'}. Откройте приложение на обоих телефонах.
              </span>
              <button
                type="button"
                onClick={onReconnect}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-amber-900 px-3 py-1.5 font-semibold text-white hover:bg-amber-800 dark:bg-amber-600 dark:hover:bg-amber-500 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Повторить поиск</span>
              </button>
            </>
          ) : (
            <>
              <span className="leading-snug">
                {contact.relaySecret
                  ? 'Автопоиск через Nostr выключен в разделе «Мой ключ».'
                  : 'Для авто-связи без повторного сканирования обновите QR один раз.'}
              </span>
              <button
                type="button"
                onClick={onOpenConnect}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-amber-900 px-3 py-1.5 font-semibold text-white hover:bg-amber-800 dark:bg-amber-600 dark:hover:bg-amber-500 whitespace-nowrap"
              >
                <QrCode className="h-3.5 w-3.5" />
                <span>Подключить QR</span>
              </button>
            </>
          )}
        </div>
      )}

      {(callError || externalCallError) && (
        <div className="flex shrink-0 items-center justify-between gap-2 bg-rose-50 px-4 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
          <span>{callError || externalCallError}</span>
          <button
            type="button"
            onClick={() => {
              setCallError('');
              onDismissCallError?.();
            }}
            aria-label="Скрыть ошибку"
            className="shrink-0 rounded-md p-1 hover:bg-rose-100 dark:hover:bg-rose-900/40"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2.5">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center px-6 py-12">
            <ShieldCheck className="h-9 w-9 text-teal-700/70 dark:text-teal-400/70" />
            <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
              Защищённый канал с {contact.displayName}
            </p>
            <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Текст, фото, файлы, голосовые и звонки передаются напрямую между устройствами.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            if (m.kind === 'call-log') {
              return (
                <div key={m.id} className="flex justify-center py-1">
                  <div className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    {m.callMode === 'video' ? (
                      <Video className="h-3.5 w-3.5" />
                    ) : (
                      <Phone className="h-3.5 w-3.5" />
                    )}
                    <span>{m.text}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {new Date(m.timestamp).toLocaleTimeString('ru-RU', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>
              );
            }

            const isMe = m.sender === 'me';
            const timeLabel = new Date(m.timestamp).toLocaleTimeString('ru-RU', {
              hour: '2-digit',
              minute: '2-digit',
            });
            const isTransferring =
              typeof m.transferProgress === 'number' && m.transferProgress < 100;

            return (
              <div key={m.id} className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[82%] sm:max-w-[70%] rounded-2xl p-2.5 text-sm leading-relaxed ${
                    isMe
                      ? 'rounded-br-md bg-teal-700 text-white'
                      : 'rounded-bl-md border border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100'
                  }`}
                >
                  {/* Image bubble */}
                  {m.kind === 'image' && (
                    <div className="space-y-1.5">
                      {m.mediaDataUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxImage({
                              src: m.mediaDataUrl!,
                              name: m.mediaName || 'photo.jpg',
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
                            isMe ? 'bg-teal-800/60' : 'bg-slate-100 dark:bg-slate-800'
                          }`}
                        >
                          <FileText className="h-4 w-4 shrink-0" />
                          <span>
                            {isTransferring
                              ? `Загрузка фото: ${m.transferProgress}%`
                              : 'Фото (очищено после перезагрузки страницы)'}
                          </span>
                        </div>
                      )}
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
                    <div className="min-w-[210px] sm:min-w-[240px] space-y-1.5 px-1">
                      {m.mediaDataUrl ? (
                        <audio controls preload="metadata" src={m.mediaDataUrl} className="h-9 w-full" />
                      ) : (
                        <p className="text-xs opacity-85">
                          {isTransferring
                            ? `Передача голосового: ${m.transferProgress}%`
                            : 'Голосовое (очищено после перезагрузки)'}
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

                  {/* File bubble */}
                  {m.kind === 'file' && (
                    <div className="flex min-w-[200px] items-center gap-3 px-1 py-0.5">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                          isMe ? 'bg-teal-800/70' : 'bg-slate-100 text-teal-700 dark:bg-slate-800 dark:text-teal-400'
                        }`}
                      >
                        <FileText className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold">
                          {m.mediaName || m.text}
                        </p>
                        <p
                          className={`text-[11px] tabular-nums ${
                            isMe ? 'text-teal-100/85' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {formatFileSize(m.mediaSize)}
                          {isTransferring ? ` · ${m.transferProgress}%` : ''}
                        </p>
                      </div>
                      {m.mediaDataUrl && (
                        <a
                          href={m.mediaDataUrl}
                          download={m.mediaName || 'file'}
                          aria-label="Скачать файл"
                          className={`flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg transition ${
                            isMe
                              ? 'bg-teal-800/70 text-white hover:bg-teal-900'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          <Download className="h-4 w-4" />
                        </a>
                      )}
                    </div>
                  )}

                  {/* Plain text bubble */}
                  {(!m.kind || m.kind === 'text') && (
                    <p className="whitespace-pre-wrap break-words px-1">{m.text}</p>
                  )}

                  <div
                    className={`mt-1 flex items-center justify-end gap-1 px-1 text-[11px] tabular-nums ${
                      isMe ? 'text-teal-100/85' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    <span>{timeLabel}</span>
                    {renderStatusIcon(m)}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {/* Bottom Composer */}
      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-2 border-t border-slate-200 bg-white px-2.5 py-2.5 pb-safe dark:border-slate-800 dark:bg-slate-900"
      >
        <input
          ref={fileInputRef}
          type="file"
          onChange={handleFileChange}
          className="hidden"
        />

        {isRecording ? (
          <>
            <button
              type="button"
              onClick={() => stopRecording(true)}
              aria-label="Отменить запись"
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/30"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 rounded-xl bg-rose-50 px-3.5 text-sm font-medium text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-600 animate-pulse" aria-hidden="true" />
              <span className="tabular-nums">
                Запись {Math.floor(recordSec / 60)}:{String(recordSec % 60).padStart(2, '0')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => stopRecording(false)}
              aria-label="Остановить и отправить"
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-teal-700 px-3.5 text-white transition hover:bg-teal-600 active:scale-95"
            >
              <Square className="h-4 w-4 fill-current" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={!isConnected}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Прикрепить фото или файл"
              title={isConnected ? 'Отправить фото или файл (до 15 МБ)' : 'Сначала подключитесь по QR'}
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Paperclip className="h-5 w-5" />
            </button>

            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={
                isConnected
                  ? 'Сообщение по P2P...'
                  : 'Нет P2P-канала (уйдёт в очередь)...'
              }
              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />

            {draft.trim() ? (
              <button
                type="submit"
                aria-label="Отправить сообщение"
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-teal-700 px-3.5 text-white transition hover:bg-teal-600 active:scale-95"
              >
                <Send className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!isConnected}
                onClick={startRecording}
                aria-label="Записать голосовое сообщение"
                title={isConnected ? 'Голосовое сообщение' : 'Сначала подключитесь по QR'}
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-teal-700 px-3.5 text-white transition hover:bg-teal-600 active:scale-95 disabled:opacity-35"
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
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/25"
              >
                <Download className="h-4 w-4" />
                <span>Скачать</span>
              </a>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Закрыть просмотр"
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl bg-white/15 text-white hover:bg-white/25"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
          <img
            src={lightboxImage.src}
            alt={lightboxImage.name}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-full rounded-xl object-contain"
          />
        </div>
      )}

      {/* Contact Safety Key Modal */}
      {showKeyInfo && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-5 pb-safe shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Ключ контакта
              </h3>
              <button
                type="button"
                onClick={() => setShowKeyInfo(false)}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Имя</p>
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  {contact.displayName}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Отпечаток ключа</p>
                <p className="font-mono text-xs font-medium text-teal-700 dark:text-teal-400">
                  {contact.fingerprint}
                </p>
              </div>
              {contact.safetyWords && (
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Контрольные слова</p>
                  <p className="font-mono text-xs text-slate-800 dark:text-slate-200">
                    {contact.safetyWords}
                  </p>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setShowKeyInfo(false);
                onDeleteContact();
              }}
              className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-200 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900/50 dark:text-rose-400 dark:hover:bg-rose-950/30"
            >
              <Trash2 className="h-4 w-4" />
              <span>Удалить контакт и историю</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
