import React, { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Moon, Radio, RefreshCw, Server, Sun } from 'lucide-react';
import type { Identity, RelayConfig, TurnConfig } from '../types';
import { DEFAULT_NOSTR_RELAYS } from '../utils/nostrSignaling';
import { PWAInstallButton } from './PWAInstallButton';

interface IdentityViewProps {
  identity: Identity;
  turnConfig: TurnConfig;
  relayConfig: RelayConfig;
  connectedRelayCount: number;
  isDark: boolean;
  onToggleTheme: () => void;
  onUpdateName: (name: string) => void;
  onUpdateTurnConfig: (cfg: TurnConfig) => void;
  onUpdateRelayConfig: (cfg: RelayConfig) => void;
  onRegenerateKey: () => void;
}

export const IdentityView: React.FC<IdentityViewProps> = ({
  identity,
  turnConfig,
  relayConfig,
  connectedRelayCount,
  isDark,
  onToggleTheme,
  onUpdateName,
  onUpdateTurnConfig,
  onUpdateRelayConfig,
  onRegenerateKey,
}) => {
  const [nameInput, setNameInput] = useState(identity.displayName);
  const [savedName, setSavedName] = useState(false);
  const [copiedFp, setCopiedFp] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const [turnDraft, setTurnDraft] = useState<TurnConfig>(turnConfig);
  const [savedTurn, setSavedTurn] = useState(false);

  const [relayDraft, setRelayDraft] = useState<RelayConfig>(relayConfig);
  const [savedRelay, setSavedRelay] = useState(false);

  useEffect(() => {
    setNameInput(identity.displayName);
  }, [identity.displayName]);

  useEffect(() => {
    setTurnDraft(turnConfig);
  }, [turnConfig]);

  useEffect(() => {
    setRelayDraft(relayConfig);
  }, [relayConfig]);

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateName(nameInput);
    setSavedName(true);
    window.setTimeout(() => setSavedName(false), 1600);
  };

  const handleSaveTurn = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateTurnConfig({
      enabled: turnDraft.enabled,
      urls: turnDraft.urls.trim(),
      username: turnDraft.username.trim(),
      credential: turnDraft.credential,
    });
    setSavedTurn(true);
    window.setTimeout(() => setSavedTurn(false), 1800);
  };

  const handleSaveRelay = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = relayDraft.relays.trim() || DEFAULT_NOSTR_RELAYS.join('\n');
    const next = { enabled: relayDraft.enabled, relays: cleaned };
    setRelayDraft(next);
    onUpdateRelayConfig(next);
    setSavedRelay(true);
    window.setTimeout(() => setSavedRelay(false), 1800);
  };

  const handleCopyFp = async () => {
    try {
      await navigator.clipboard.writeText(`${identity.fingerprint} (${identity.safetyWords})`);
      setCopiedFp(true);
      window.setTimeout(() => setCopiedFp(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-6 pb-24 lg:pb-8 space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Мой криптоключ
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Ключ хранится только на вашем устройстве и заменяет номер телефона и регистрацию.
          </p>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Переключить тему"
          className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
        </button>
      </div>

      {/* Fingerprint Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-400">
            <KeyRound className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-slate-500 dark:text-slate-400">Уникальный ID (ECDSA P-256)</p>
            <p className="truncate font-mono text-base font-semibold text-slate-900 dark:text-white">
              {identity.fingerprint}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyFp}
            aria-label="Скопировать отпечаток ключа"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            {copiedFp ? <Check className="h-4 w-4 text-teal-600" /> : <Copy className="h-4 w-4" />}
          </button>
        </div>

        <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Контрольные слова для сверки при встрече
          </p>
          <p className="mt-1 font-mono text-sm font-medium text-slate-800 dark:text-slate-200">
            {identity.safetyWords}
          </p>
        </div>
      </div>

      {/* Display Name */}
      <form
        onSubmit={handleSaveName}
        className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3"
      >
        <label
          htmlFor="display-name-input"
          className="block text-sm font-semibold text-slate-900 dark:text-slate-100"
        >
          Имя устройства в чате
        </label>
        <div className="flex gap-2">
          <input
            id="display-name-input"
            type="text"
            maxLength={32}
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="submit"
            className="min-h-[44px] shrink-0 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-teal-700 dark:hover:bg-teal-600 whitespace-nowrap"
          >
            {savedName ? 'Сохранено' : 'Сохранить'}
          </button>
        </div>
      </form>

      {/* Optional Custom TURN Server */}
      <form
        onSubmit={handleSaveTurn}
        className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Server className="mt-0.5 h-5 w-5 shrink-0 text-teal-700 dark:text-teal-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Свой TURN-сервер (необязательно)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Помогает пробить строгий NAT мобильного интернета (4G/5G). Данные хранятся только на этом телефоне и применяются к новым QR-подключениям.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={turnDraft.enabled}
            onClick={() => {
              const next = { ...turnDraft, enabled: !turnDraft.enabled };
              setTurnDraft(next);
              onUpdateTurnConfig(next);
            }}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
              turnDraft.enabled ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                turnDraft.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {turnDraft.enabled && (
          <div className="space-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div>
              <label
                htmlFor="turn-urls-input"
                className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Адрес TURN / TURNS (можно несколько через запятую)
              </label>
              <input
                id="turn-urls-input"
                type="text"
                value={turnDraft.urls}
                onChange={(e) => setTurnDraft({ ...turnDraft, urls: e.target.value })}
                placeholder="turn:turn.example.com:3478, turns:turn.example.com:5349"
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="turn-user-input"
                  className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300"
                >
                  Логин
                </label>
                <input
                  id="turn-user-input"
                  type="text"
                  autoComplete="off"
                  value={turnDraft.username}
                  onChange={(e) => setTurnDraft({ ...turnDraft, username: e.target.value })}
                  placeholder="username"
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="turn-pass-input"
                  className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300"
                >
                  Пароль
                </label>
                <input
                  id="turn-pass-input"
                  type="password"
                  autoComplete="off"
                  value={turnDraft.credential}
                  onChange={(e) => setTurnDraft({ ...turnDraft, credential: e.target.value })}
                  placeholder="password"
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <button
              type="submit"
              className="min-h-[44px] rounded-xl bg-teal-700 px-5 py-2 text-xs font-semibold text-white transition hover:bg-teal-600"
            >
              {savedTurn ? 'TURN сохранён' : 'Сохранить TURN'}
            </button>
          </div>
        )}
      </form>

      {/* Decentralized Nostr Signaling Relays */}
      <form
        onSubmit={handleSaveRelay}
        className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Radio className="mt-0.5 h-5 w-5 shrink-0 text-teal-700 dark:text-teal-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Nostr-реле для авто-подключения
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Позволяет сопряжённым телефонам находить друг друга без повторного QR. Все сигналы шифруются ключом AES-256-GCM.
                {relayDraft.enabled ? ` Активных реле: ${connectedRelayCount}.` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={relayDraft.enabled}
            onClick={() => {
              const next = { ...relayDraft, enabled: !relayDraft.enabled };
              setRelayDraft(next);
              onUpdateRelayConfig(next);
            }}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
              relayDraft.enabled ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                relayDraft.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {relayDraft.enabled && (
          <div className="space-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div>
              <label
                htmlFor="nostr-relays-input"
                className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Адреса реле (wss://, по одному в строке)
              </label>
              <textarea
                id="nostr-relays-input"
                rows={3}
                value={relayDraft.relays}
                onChange={(e) => setRelayDraft({ ...relayDraft, relays: e.target.value })}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                className="min-h-[44px] rounded-xl bg-teal-700 px-5 py-2 text-xs font-semibold text-white transition hover:bg-teal-600"
              >
                {savedRelay ? 'Реле сохранены' : 'Сохранить реле'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = { ...relayDraft, relays: DEFAULT_NOSTR_RELAYS.join('\n') };
                  setRelayDraft(next);
                  onUpdateRelayConfig(next);
                }}
                className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                По умолчанию
              </button>
            </div>
          </div>
        )}
      </form>

      {/* Install on Android / iPhone */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Установка как приложение на Android
        </h2>
        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Это PWA-приложение устанавливается на рабочий экран Android прямо из Chrome и работает даже без интернета (в локальной Wi-Fi сети).
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <PWAInstallButton />
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Сгенерировать новый ключ</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onRegenerateKey();
                  setConfirmReset(false);
                }}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 whitespace-nowrap"
              >
                Подтвердить смену ключа
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Отмена
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
