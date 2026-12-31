import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Phone,
  QrCode,
  Send,
  ShieldCheck,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type { ChatMessage, ConnectionStatus, Contact } from '../types';

interface ChatViewProps {
  contact: Contact;
  messages: ChatMessage[];
  status: ConnectionStatus;
  externalCallError?: string;
  onDismissCallError?: () => void;
  onBack: () => void;
  onSendMessage: (text: string) => void;
  onStartCall: (mode: 'audio' | 'video') => Promise<void> | void;
  onOpenConnect: () => void;
  onDeleteContact: () => void;
}

export const ChatView: React.FC<ChatViewProps> = ({
  contact,
  messages,
  status,
  externalCallError,
  onDismissCallError,
  onBack,
  onSendMessage,
  onStartCall,
  onOpenConnect,
  onDeleteContact,
}) => {
  const [draft, setDraft] = useState('');
  const [showKeyInfo, setShowKeyInfo] = useState(false);
  const [callError, setCallError] = useState('');
  const [callStarting, setCallStarting] = useState(false);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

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

  const isConnected = status === 'connected';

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
              {contact.displayName.slice(0, 2).toUpperCase()}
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
          <span className="leading-snug">
            Без сервера сообщения доходят только при активном P2P-канале.
          </span>
          <button
            type="button"
            onClick={onOpenConnect}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-amber-900 px-3 py-1.5 font-semibold text-white hover:bg-amber-800 dark:bg-amber-600 dark:hover:bg-amber-500 whitespace-nowrap"
          >
            <QrCode className="h-3.5 w-3.5" />
            <span>Подключить QR</span>
          </button>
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
              Сообщения и звонки передаются напрямую между устройствами. Сверьте ключ безопасности, нажав на имя контакта сверху.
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
            return (
              <div
                key={m.id}
                className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[82%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                    isMe
                      ? 'rounded-br-md bg-teal-700 text-white'
                      : 'rounded-bl-md border border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100'
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">{m.text}</p>
                  <div
                    className={`mt-1 flex items-center justify-end gap-1 text-[11px] tabular-nums ${
                      isMe ? 'text-teal-100/85' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    <span>
                      {new Date(m.timestamp).toLocaleTimeString('ru-RU', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {isMe &&
                      (m.status === 'delivered' ? (
                        <CheckCheck className="h-3.5 w-3.5" />
                      ) : m.status === 'sent' ? (
                        <Check className="h-3.5 w-3.5 opacity-85" />
                      ) : (
                        <span title="В очереди — отправится при подключении">
                          <Clock className="h-3 w-3 opacity-75" />
                        </span>
                      ))}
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
        className="flex shrink-0 items-center gap-2 border-t border-slate-200 bg-white px-3 py-2.5 pb-safe dark:border-slate-800 dark:bg-slate-900"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={
            isConnected
              ? 'Сообщение напрямую по P2P...'
              : 'Нет P2P-канала (сохранится локально)...'
          }
          className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          aria-label="Отправить сообщение"
          className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-teal-700 px-3.5 text-white transition hover:bg-teal-600 active:scale-95 disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>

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
