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
  handshakeStage: HandshakeStage;
  offerToken: string;
  answerToken: string;
  handshakeError: string;
  onCreateOffer: () => void;
  onAcceptOffer: (token: string) => void;
  onCompleteAnswer: (token: string) => void;
  onReset: () => void;
}

export const ConnectView: React.FC<ConnectViewProps> = ({
  networkMode,
  onChangeNetworkMode,
  handshakeStage,
  offerToken,
  answerToken,
  handshakeError,
  onCreateOffer,
  onAcceptOffer,
  onCompleteAnswer,
  onReset,
}) => {
  const [role, setRole] = useState<'create' | 'scan'>('create');
  const [scannerMode, setScannerMode] = useState<'offer' | 'answer' | null>(null);
  const [pasteValue, setPasteValue] = useState('');

  const handleRoleSwitch = (nextRole: 'create' | 'scan') => {
    setRole(nextRole);
    setPasteValue('');
    onReset();
  };

  const handleScanResult = (value: string) => {
    const mode = scannerMode;
    setScannerMode(null);
    if (mode === 'offer') {
      onAcceptOffer(value);
    } else if (mode === 'answer') {
      onCompleteAnswer(value);
    }
  };

  const handlePasteSubmit = (e: React.FormEvent, mode: 'offer' | 'answer') => {
    e.preventDefault();
    const cleaned = pasteValue.trim();
    if (!cleaned) return;
    setPasteValue('');
    if (mode === 'offer') {
      onAcceptOffer(cleaned);
    } else {
      onCompleteAnswer(cleaned);
    }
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
    <div className="mx-auto w-full max-w-2xl px-4 py-6 pb-24 lg:pb-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
          Прямое P2P подключение
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Устройства соединяются напрямую без вашего сервера. Одно устройство создаёт QR-ключ, второе сканирует его и показывает ответный QR.
        </p>
      </div>

      {/* Role segmented switch */}
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-200/70 p-1 dark:bg-slate-800/80">
        <button
          type="button"
          onClick={() => handleRoleSwitch('create')}
          className={`min-h-[44px] rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold transition whitespace-nowrap ${
            role === 'create'
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          1. Создать QR (Пригласить)
        </button>
        <button
          type="button"
          onClick={() => handleRoleSwitch('scan')}
          className={`min-h-[44px] rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold transition whitespace-nowrap ${
            role === 'scan'
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          2. Сканировать QR (Ответить)
        </button>
      </div>

      {/* Network mode selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start gap-3">
          <Wifi className="mt-0.5 h-5 w-5 shrink-0 text-teal-700 dark:text-teal-400" />
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Режим сети
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {networkMode === 'local-only'
                ? 'Строго 0 серверов: работает в одном Wi-Fi или точке доступа'
                : 'Публичный STUN для связи через интернет (без сервера сообщений)'}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => onChangeNetworkMode('internet')}
            className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition whitespace-nowrap ${
              networkMode === 'internet'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Интернет
          </button>
          <button
            type="button"
            onClick={() => onChangeNetworkMode('local-only')}
            className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition whitespace-nowrap ${
              networkMode === 'local-only'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Только Wi-Fi
          </button>
        </div>
      </div>

      {handshakeError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
        >
          {handshakeError}
        </div>
      )}

      {role === 'create' ? (
        <div className="space-y-4">
          {!offerToken ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-400">
                <QrCode className="h-7 w-7" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
                Шаг 1. Создайте ключ приглашения
              </h2>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                Сгенерируйте одноразовый QR-код. Второй телефон должен отсканировать его во вкладке «Сканировать QR».
              </p>
              <button
                type="button"
                disabled={handshakeStage === 'generating-offer'}
                onClick={onCreateOffer}
                className="mt-5 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-teal-700 px-6 py-3 text-sm font-semibold text-white transition hover:bg-teal-600 active:scale-[0.98] disabled:opacity-60"
              >
                {handshakeStage === 'generating-offer' ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Сбор маршрутов...</span>
                  </>
                ) : (
                  <>
                    <QrCode className="h-4 w-4" />
                    <span>Создать QR-ключ</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <>
              <QRCodeCard
                value={offerToken}
                label="Шаг 1. Покажите этот QR-код собеседнику"
                hint="Или скопируйте ключ и отправьте любым способом (в том числе в соседнюю вкладку для теста)."
              />

              <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Шаг 2. Примите ответ второго устройства
                    </h3>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      После сканирования на втором телефоне появится ответный QR-код (K2Z). Отсканируйте его здесь.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onReset}
                    aria-label="Сбросить"
                    className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={handshakeStage === 'connecting'}
                  onClick={() => setScannerMode('answer')}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-teal-600 active:scale-[0.98] disabled:opacity-60"
                >
                  {handshakeStage === 'connecting' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Устанавливаем P2P-канал...</span>
                    </>
                  ) : (
                    <>
                      <ScanLine className="h-4 w-4" />
                      <span>Сканировать ответный QR</span>
                    </>
                  )}
                </button>

                <form onSubmit={(e) => handlePasteSubmit(e, 'answer')} className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Или вставьте ответный ключ K2Z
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
                      className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={!pasteValue.trim() || handshakeStage === 'connecting'}
                      className="min-h-[44px] shrink-0 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-700 dark:hover:bg-slate-600 whitespace-nowrap"
                    >
                      Подключить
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
            <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-5">
              <div className="text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-400">
                  <ScanLine className="h-7 w-7" />
                </div>
                <h2 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
                  Отсканируйте QR-приглашение
                </h2>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                  Наведите камеру на экран первого устройства или вставьте ключ приглашения K1Z.
                </p>
                <button
                  type="button"
                  disabled={handshakeStage === 'generating-answer'}
                  onClick={() => setScannerMode('offer')}
                  className="mt-5 inline-flex min-h-[48px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-teal-700 px-6 py-3 text-sm font-semibold text-white transition hover:bg-teal-600 active:scale-[0.98] disabled:opacity-60"
                >
                  {handshakeStage === 'generating-answer' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Формируем ответ...</span>
                    </>
                  ) : (
                    <>
                      <ScanLine className="h-4 w-4" />
                      <span>Открыть сканер QR</span>
                    </>
                  )}
                </button>
              </div>

              <form onSubmit={(e) => handlePasteSubmit(e, 'offer')} className="space-y-2 pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Или вставьте ключ приглашения K1Z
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
                    className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={!pasteValue.trim() || handshakeStage === 'generating-answer'}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-700 dark:hover:bg-slate-600 whitespace-nowrap"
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
                label="Ответный QR-код готов"
                hint="Покажите этот QR первому устройству (или отправьте ключ K2Z). Чат откроется автоматически после сканирования."
              />
              <button
                type="button"
                onClick={onReset}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white py-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Начать подключение заново
              </button>
            </div>
          )}
        </div>
      )}

      <div className="flex items-start gap-3 rounded-2xl border border-slate-200/80 bg-slate-100/70 p-4 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
        <p className="leading-relaxed">
          Весь трафик (текст, голос и видео) шифруется стандартным протоколом WebRTC DTLS-SRTP и идёт напрямую между устройствами. После установки связи звонки работают в один клик без повторного сканирования QR.
        </p>
      </div>

      {scannerMode && (
        <QRScannerModal
          title={scannerMode === 'offer' ? 'Сканируйте QR приглашения' : 'Сканируйте ответный QR'}
          subtitle={
            scannerMode === 'offer'
              ? 'Наведите камеру на QR-код первого устройства (K1Z).'
              : 'Наведите камеру на ответный QR-код второго устройства (K2Z).'
          }
          onScan={handleScanResult}
          onClose={() => setScannerMode(null)}
        />
      )}
    </div>
  );
};
