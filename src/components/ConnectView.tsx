import React, { useState } from 'react';
import {
  ArrowRight,
  ClipboardPaste,
  Loader2,
  QrCode,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import type { HandshakeStage, NetworkMode } from '../types';
import { QRCodeCard } from './QRCodeCard';
import { QRScannerModal } from './QRScannerModal';

interface ConnectViewProps {
  networkMode: NetworkMode;
  onChangeNetworkMode: (mode: NetworkMode) => void;
  relayEnabled: boolean;
  connectedRelayCount: number;
  totalRelayCount: number;
  handshakeStage: HandshakeStage;
  offerToken: string;
  answerToken: string;
  inviteToken: string;
  handshakeError: string;
  onCreateOffer: () => void;
  onAcceptOffer: (token: string) => void;
  onCompleteAnswer: (token: string) => void;
  onCreateInvite: () => void;
  onAcceptInvite: (token: string) => void;
  onReset: () => void;
}

export const ConnectView: React.FC<ConnectViewProps> = ({
  networkMode,
  onChangeNetworkMode,
  relayEnabled,
  connectedRelayCount,
  totalRelayCount,
  handshakeStage,
  offerToken,
  answerToken,
  inviteToken,
  handshakeError,
  onCreateOffer,
  onAcceptOffer,
  onCompleteAnswer,
  onCreateInvite,
  onAcceptInvite,
  onReset,
}) => {
  const canUseAutoQR = networkMode === 'internet' && relayEnabled;
  const [pairingType, setPairingType] = useState<'auto' | 'offline'>(
    canUseAutoQR ? 'auto' : 'offline'
  );
  const [role, setRole] = useState<'create' | 'scan'>('create');
  const [scannerMode, setScannerMode] = useState<'offer' | 'answer' | 'invite' | null>(null);
  const [pasteValue, setPasteValue] = useState('');

  const effectivePairing: 'auto' | 'offline' = canUseAutoQR ? pairingType : 'offline';

  const handlePairingSwitch = (next: 'auto' | 'offline') => {
    setPairingType(next);
    setPasteValue('');
    onReset();
  };

  const handleRoleSwitch = (nextRole: 'create' | 'scan') => {
    setRole(nextRole);
    setPasteValue('');
    onReset();
  };

  const dispatchToken = (raw: string, fallbackMode: 'offer' | 'answer' | 'invite') => {
    const cleaned = raw.trim();
    if (!cleaned) return;
    if (cleaned.startsWith('K3R:')) {
      onAcceptInvite(cleaned);
    } else if (cleaned.startsWith('K2Z:') || cleaned.startsWith('K2R:')) {
      onCompleteAnswer(cleaned);
    } else if (cleaned.startsWith('K1Z:') || cleaned.startsWith('K1R:')) {
      onAcceptOffer(cleaned);
    } else if (fallbackMode === 'invite') {
      onAcceptInvite(cleaned);
    } else if (fallbackMode === 'answer') {
      onCompleteAnswer(cleaned);
    } else {
      onAcceptOffer(cleaned);
    }
  };

  const handleScanResult = (value: string) => {
    const mode = scannerMode || 'offer';
    setScannerMode(null);
    dispatchToken(value, mode);
  };

  const handlePasteSubmit = (e: React.FormEvent, mode: 'offer' | 'answer' | 'invite') => {
    e.preventDefault();
    const cleaned = pasteValue.trim();
    if (!cleaned) return;
    setPasteValue('');
    dispatchToken(cleaned, mode);
  };

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) setPasteValue(text.trim());
    } catch {
      // Clipboard read denied
    }
  };

  return (
    <div className="mx-auto w-full max-w-xl px-4 py-6 pb-24 lg:pb-8 space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Добавить контакт
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
          {effectivePairing === 'auto'
            ? 'Один телефон показывает QR, второй сканирует. После этого вы всегда находите друг друга автоматически.'
            : 'Для общения в одном Wi-Fi без интернета: обменяйтесь двумя QR-кодами.'}
        </p>
      </div>

      {/* Role segmented switch */}
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-200/70 p-1 dark:bg-slate-800/80">
        <button
          type="button"
          onClick={() => handleRoleSwitch('create')}
          className={`min-h-[44px] rounded-xl px-2.5 py-2 text-xs sm:text-sm font-semibold transition whitespace-nowrap ${
            role === 'create'
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          Показать мой QR
        </button>
        <button
          type="button"
          onClick={() => handleRoleSwitch('scan')}
          className={`min-h-[44px] rounded-xl px-2.5 py-2 text-xs sm:text-sm font-semibold transition whitespace-nowrap ${
            role === 'scan'
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          Сканировать QR
        </button>
      </div>

      {handshakeError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
        >
          {handshakeError}
        </div>
      )}

      {/* Main Action Card */}
      {effectivePairing === 'auto' ? (
        role === 'create' ? (
          <div className="space-y-4">
            {!inviteToken ? (
              <div className="rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-400">
                  <QrCode className="h-8 w-8" />
                </div>
                <h2 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
                  Пригласить собеседника
                </h2>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                  Создайте QR-код и покажите его другому телефону — или отправьте ссылку-ключ любым способом.
                </p>
                <button
                  type="button"
                  onClick={onCreateInvite}
                  className="mt-5 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-teal-700 px-7 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-600 active:scale-[0.98]"
                >
                  <QrCode className="h-4 w-4" />
                  <span>Показать QR-приглашение</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <QRCodeCard
                  value={inviteToken}
                  label="Покажите этот QR собеседнику"
                  hint="Также можно скопировать код и отправить в другом приложении."
                />
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-teal-200/80 bg-teal-50/80 px-4 py-3 text-xs text-teal-900 dark:border-teal-900/50 dark:bg-teal-950/35 dark:text-teal-200">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    <span className="truncate">
                      Ждём сканирования... ({connectedRelayCount}/{totalRelayCount} реле)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onReset}
                    aria-label="Сбросить"
                    className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-full hover:bg-teal-100 dark:hover:bg-teal-900/40"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-5">
            <div className="text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-400">
                <ScanLine className="h-8 w-8" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
                Отсканируйте код собеседника
              </h2>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                Наведите камеру на экран другого телефона — чат добавится и откроется сам.
              </p>
              <button
                type="button"
                onClick={() => setScannerMode('invite')}
                className="mt-5 inline-flex min-h-[48px] w-full sm:w-auto items-center justify-center gap-2 rounded-full bg-teal-700 px-7 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-600 active:scale-[0.98]"
              >
                <ScanLine className="h-4 w-4" />
                <span>Открыть камеру</span>
              </button>
            </div>

            <form
              onSubmit={(e) => handlePasteSubmit(e, 'invite')}
              className="space-y-2 pt-4 border-t border-slate-100 dark:border-slate-800"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Или вставьте полученный код
                </span>
                <button
                  type="button"
                  onClick={handlePasteClipboard}
                  className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline dark:text-teal-400"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  Вставить
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={pasteValue}
                  onChange={(e) => setPasteValue(e.target.value)}
                  placeholder="Вставьте код приглашения..."
                  className="min-w-0 flex-1 rounded-full border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={!pasteValue.trim()}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40 dark:bg-teal-700 dark:hover:bg-teal-600 whitespace-nowrap"
                >
                  <span>Готово</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>
          </div>
        )
      ) : role === 'create' ? (
        <div className="space-y-4">
          {!offerToken ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-400">
                <QrCode className="h-8 w-8" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
                Шаг 1. Создайте QR-ключ
              </h2>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                Работает полностью без серверов внутри одной Wi-Fi сети или точки доступа.
              </p>
              <button
                type="button"
                disabled={handshakeStage === 'generating-offer'}
                onClick={onCreateOffer}
                className="mt-5 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-teal-700 px-7 py-3 text-sm font-semibold text-white transition hover:bg-teal-600 disabled:opacity-60"
              >
                {handshakeStage === 'generating-offer' ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Создание...</span>
                  </>
                ) : (
                  <>
                    <QrCode className="h-4 w-4" />
                    <span>Создать QR</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <>
              <QRCodeCard
                value={offerToken}
                label="Шаг 1. Покажите этот QR собеседнику"
                hint="После сканирования на втором телефоне появится ответный QR."
              />

              <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Шаг 2. Отсканируйте ответный QR
                    </h3>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Когда второй телефон покажет свой код, наведите камеру здесь.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onReset}
                    aria-label="Сбросить"
                    className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={handshakeStage === 'connecting'}
                  onClick={() => setScannerMode('answer')}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-teal-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-teal-600 disabled:opacity-60"
                >
                  {handshakeStage === 'connecting' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Подключение...</span>
                    </>
                  ) : (
                    <>
                      <ScanLine className="h-4 w-4" />
                      <span>Сканировать ответ</span>
                    </>
                  )}
                </button>

                <form onSubmit={(e) => handlePasteSubmit(e, 'answer')} className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Или вставьте ответный код
                    </span>
                    <button
                      type="button"
                      onClick={handlePasteClipboard}
                      className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline dark:text-teal-400"
                    >
                      <ClipboardPaste className="h-3.5 w-3.5" />
                      Вставить
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={pasteValue}
                      onChange={(e) => setPasteValue(e.target.value)}
                      placeholder="K2Z:..."
                      className="min-w-0 flex-1 rounded-full border border-slate-200 bg-slate-50 px-4 py-2.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={!pasteValue.trim() || handshakeStage === 'connecting'}
                      className="min-h-[44px] shrink-0 rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40 dark:bg-teal-700"
                    >
                      Войти
                    </button>
                  </div>
                </form>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {!answerToken ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-5">
              <div className="text-center">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-400">
                  <ScanLine className="h-8 w-8" />
                </div>
                <h2 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
                  Сканируйте QR первого телефона
                </h2>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                  После сканирования появится ответный код для завершения связи.
                </p>
                <button
                  type="button"
                  disabled={handshakeStage === 'generating-answer'}
                  onClick={() => setScannerMode('offer')}
                  className="mt-5 inline-flex min-h-[48px] w-full sm:w-auto items-center justify-center gap-2 rounded-full bg-teal-700 px-7 py-3 text-sm font-semibold text-white transition hover:bg-teal-600 disabled:opacity-60"
                >
                  {handshakeStage === 'generating-answer' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Формирование ответа...</span>
                    </>
                  ) : (
                    <>
                      <ScanLine className="h-4 w-4" />
                      <span>Открыть камеру</span>
                    </>
                  )}
                </button>
              </div>

              <form onSubmit={(e) => handlePasteSubmit(e, 'offer')} className="space-y-2 pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Или вставьте код K1Z
                  </span>
                  <button
                    type="button"
                    onClick={handlePasteClipboard}
                    className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline dark:text-teal-400"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    Вставить
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={pasteValue}
                    onChange={(e) => setPasteValue(e.target.value)}
                    placeholder="K1Z:..."
                    className="min-w-0 flex-1 rounded-full border border-slate-200 bg-slate-50 px-4 py-2.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={!pasteValue.trim() || handshakeStage === 'generating-answer'}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40 dark:bg-teal-700"
                  >
                    <span>Далее</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <div className="space-y-4">
              <QRCodeCard
                value={answerToken}
                label="Ответный QR готов"
                hint="Покажите этот QR первому телефону — чат откроется автоматически."
              />
              <button
                type="button"
                onClick={onReset}
                className="min-h-[44px] w-full rounded-full border border-slate-200 bg-white py-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
              >
                Начать заново
              </button>
            </div>
          )}
        </div>
      )}

      {/* Compact Secondary Options */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Wifi className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Режим подключения
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1 rounded-full bg-slate-100 p-0.5 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => onChangeNetworkMode('internet')}
              className={`min-h-[32px] rounded-full px-3 text-xs font-medium transition ${
                networkMode === 'internet'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Интернет
            </button>
            <button
              type="button"
              onClick={() => onChangeNetworkMode('local-only')}
              className={`min-h-[32px] rounded-full px-3 text-xs font-medium transition ${
                networkMode === 'local-only'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Wi-Fi
            </button>
          </div>
        </div>

        {canUseAutoQR && (
          <div className="flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400">
              {effectivePairing === 'auto'
                ? 'Быстрое добавление (1 сканирование)'
                : 'Офлайн-режим (2 сканирования без реле)'}
            </span>
            <button
              type="button"
              onClick={() => handlePairingSwitch(effectivePairing === 'auto' ? 'offline' : 'auto')}
              className="font-semibold text-teal-700 hover:underline dark:text-teal-400 whitespace-nowrap"
            >
              {effectivePairing === 'auto' ? 'Офлайн 2-QR' : 'Быстрый QR'}
            </button>
          </div>
        )}
      </div>

      <div className="flex items-start gap-2.5 px-1 text-xs text-slate-500 dark:text-slate-400">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
        <p className="leading-relaxed">
          Переписка, файлы и звонки шифруются на устройствах и не сохраняются на сторонних серверах.
        </p>
      </div>

      {scannerMode && (
        <QRScannerModal
          title="Сканируйте QR контакта"
          subtitle="Наведите камеру на QR-код на экране собеседника."
          onScan={handleScanResult}
          onClose={() => setScannerMode(null)}
        />
      )}
    </div>
  );
};
