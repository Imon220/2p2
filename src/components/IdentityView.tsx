import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  Copy,
  Download,
  Info,
  Moon,
  Radio,
  RefreshCw,
  Server,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { APP_BUILD_DATE, APP_DISPLAY_VERSION, APP_VERSION } from '../constants/version';
import type { Identity, RelayConfig, TurnConfig } from '../types';
import {
  checkForAppUpdate,
  checkLatestGitHubRelease,
  isRunningAsStandalone,
  type GitHubReleaseInfo,
} from '../utils/appUpdate';
import {
  decryptBackupJson,
  encryptBackupJson,
  isEncryptedBackup,
} from '../utils/cryptoIdentity';
import { DEFAULT_NOSTR_RELAYS } from '../utils/nostrSignaling';
import {
  getNotificationPermission,
  requestNotificationPermission,
  type NotificationPermState,
} from '../utils/notifications';
import { PWAInstallButton } from './PWAInstallButton';

interface IdentityViewProps {
  identity: Identity;
  turnConfig: TurnConfig;
  relayConfig: RelayConfig;
  connectedRelayCount: number;
  totalRelayCount: number;
  routeMemoryCount: number;
  isDark: boolean;
  onToggleTheme: () => void;
  onUpdateName: (name: string) => void;
  onUpdateTurnConfig: (cfg: TurnConfig) => void;
  onUpdateRelayConfig: (cfg: RelayConfig) => void;
  onReconnectRelays: () => void;
  onRegenerateKey: () => void;
  onExportBackup: () => string;
  onImportBackup: (rawJson: string) => { contactsCount: number };
  onClearRouteMemory: () => void;
}

export const IdentityView: React.FC<IdentityViewProps> = ({
  identity,
  turnConfig,
  relayConfig,
  connectedRelayCount,
  totalRelayCount,
  routeMemoryCount,
  isDark,
  onToggleTheme,
  onUpdateName,
  onUpdateTurnConfig,
  onUpdateRelayConfig,
  onReconnectRelays,
  onRegenerateKey,
  onExportBackup,
  onImportBackup,
  onClearRouteMemory,
}) => {
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const [savedName, setSavedName] = useState(false);
  const [copiedFp, setCopiedFp] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const [turnDraft, setTurnDraft] = useState<TurnConfig>(turnConfig);
  const [savedTurn, setSavedTurn] = useState(false);

  const [relayDraft, setRelayDraft] = useState<RelayConfig>(relayConfig);
  const [savedRelay, setSavedRelay] = useState(false);

  const [backupPassword, setBackupPassword] = useState('');
  const [backupStatus, setBackupStatus] = useState('');
  const [backupError, setBackupError] = useState('');
  const [updateStatus, setUpdateStatus] = useState('');
  const [availableRelease, setAvailableRelease] = useState<GitHubReleaseInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [notifPerm, setNotifPerm] = useState<NotificationPermState>(() => getNotificationPermission());
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const isStandalone = isRunningAsStandalone();

  useEffect(() => {
    const el = nameInputRef.current;
    if (el && document.activeElement !== el) {
      el.value = identity.displayName;
    }
  }, [identity.displayName]);

  useEffect(() => {
    setTurnDraft(turnConfig);
  }, [turnConfig]);

  useEffect(() => {
    setRelayDraft(relayConfig);
  }, [relayConfig]);

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    const rawValue = nameInputRef.current?.value ?? identity.displayName;
    const trimmed = rawValue.trim().slice(0, 32) || 'Мой телефон';
    onUpdateName(trimmed);
    if (nameInputRef.current) {
      nameInputRef.current.value = trimmed;
      nameInputRef.current.blur();
    }
    setSavedName(true);
    window.setTimeout(() => setSavedName(false), 2000);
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

  const handleExportBackup = async () => {
    setBackupError('');
    setBackupStatus('');
    try {
      const plainJson = onExportBackup();
      const pw = backupPassword.trim();
      const payload = pw ? await encryptBackupJson(plainJson, pw) : plainJson;
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = pw
        ? `klyuch-backup-${APP_DISPLAY_VERSION}-encrypted.json`
        : `klyuch-backup-${APP_DISPLAY_VERSION}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupStatus(pw ? 'Зашифрованная копия сохранена' : 'Копия сохранена (без пароля)');
      window.setTimeout(() => setBackupStatus(''), 3000);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Не удалось создать файл резервной копии.');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setBackupError('');
    setBackupStatus('');
    try {
      const text = await file.text();
      const decoded = isEncryptedBackup(text)
        ? await decryptBackupJson(text, backupPassword.trim())
        : text;
      const res = onImportBackup(decoded);
      setBackupStatus(`Восстановлено · контактов: ${res.contactsCount}`);
      window.setTimeout(() => setBackupStatus(''), 3500);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Ошибка чтения резервной копии.');
    } finally {
      input.value = '';
    }
  };

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    setUpdateStatus('');
    setAvailableRelease(null);

    const [swResult, ghRelease] = await Promise.all([
      checkForAppUpdate(),
      checkLatestGitHubRelease(APP_VERSION),
    ]);

    if (swResult === 'updated') {
      setUpdateStatus('Найдено веб-обновление — перезапуск...');
    } else if (ghRelease?.isNewer) {
      setAvailableRelease(ghRelease);
      setUpdateStatus(`Доступна новая версия v${ghRelease.version}`);
    } else if (ghRelease) {
      setUpdateStatus(`У вас последняя версия (${APP_DISPLAY_VERSION})`);
    } else if (swResult === 'unsupported') {
      setUpdateStatus('Не удалось проверить релизы (проверьте интернет)');
    } else {
      setUpdateStatus(`У вас последняя версия (${APP_DISPLAY_VERSION})`);
    }
    setCheckingUpdate(false);
  };

  return (
    <div className="mx-auto w-full max-w-xl px-4 py-6 pb-24 lg:pb-8 space-y-5">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Настройки
        </h1>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Переключить тему"
          className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          <span>{isDark ? 'Светлая' : 'Тёмная'}</span>
        </button>
      </div>

      {/* Messenger Profile Card */}
      <form
        onSubmit={handleSaveName}
        className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-4"
      >
        <div className="flex items-center gap-3.5">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-teal-600 to-teal-800 text-base font-bold text-white shadow-sm">
            {Array.from(identity.displayName).slice(0, 2).join('').toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-bold text-slate-900 dark:text-white">
              {identity.displayName}
            </p>
            <p className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">
              {identity.fingerprint}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyFp}
            aria-label="Скопировать ID"
            className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            {copiedFp ? <Check className="h-4 w-4 text-teal-600" /> : <Copy className="h-4 w-4" />}
          </button>
        </div>

        <div className="flex gap-2 border-t border-slate-100 pt-3.5 dark:border-slate-800">
          <input
            ref={nameInputRef}
            id="display-name-input"
            type="text"
            maxLength={32}
            enterKeyHint="done"
            defaultValue={identity.displayName}
            placeholder="Ваше имя"
            className="min-h-[44px] min-w-0 flex-1 rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="submit"
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full bg-teal-700 px-5 py-2 text-xs font-semibold text-white transition hover:bg-teal-600 whitespace-nowrap"
          >
            {savedName ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span>Готово</span>
              </>
            ) : (
              <span>Сохранить</span>
            )}
          </button>
        </div>

        {savedName && (
          <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
            Имя сохранено и обновлено для контактов
          </p>
        )}

        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Контрольные слова: <span className="font-mono text-slate-700 dark:text-slate-300">{identity.safetyWords}</span>
        </p>
      </form>

      {/* Auto-Discovery / Nostr Relays */}
      <form
        onSubmit={handleSaveRelay}
        className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Radio className="mt-0.5 h-5 w-5 shrink-0 text-teal-700 dark:text-teal-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Поиск контактов (Nostr-реле)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {relayDraft.enabled
                  ? `Подключено серверов: ${connectedRelayCount} из ${totalRelayCount}.`
                  : 'Выключено — работает только ручной обмен QR.'}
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
            <textarea
              id="nostr-relays-input"
              rows={3}
              value={relayDraft.relays}
              onChange={(e) => setRelayDraft({ ...relayDraft, relays: e.target.value })}
              className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                className="min-h-[40px] rounded-full bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-600"
              >
                {savedRelay ? 'Сохранено' : 'Сохранить'}
              </button>
              <button
                type="button"
                onClick={onReconnectRelays}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Переподключить</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = { ...relayDraft, relays: DEFAULT_NOSTR_RELAYS.join('\n') };
                  setRelayDraft(next);
                  onUpdateRelayConfig(next);
                }}
                className="min-h-[40px] rounded-full px-3 py-2 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400"
              >
                Сбросить
              </button>
            </div>
          </div>
        )}
      </form>

      {/* Optional Custom TURN Server */}
      <form
        onSubmit={handleSaveTurn}
        className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Server className="mt-0.5 h-5 w-5 shrink-0 text-teal-700 dark:text-teal-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Свой TURN-сервер (для 4G/5G)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Нужен, если мобильный оператор блокирует прямые P2P-звонки и передачу файлов.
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
            <input
              id="turn-urls-input"
              type="text"
              value={turnDraft.urls}
              onChange={(e) => setTurnDraft({ ...turnDraft, urls: e.target.value })}
              placeholder="turn:turn.example.com:3478, turns:turn.example.com:5349"
              className="min-h-[44px] w-full rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                id="turn-user-input"
                type="text"
                autoComplete="off"
                value={turnDraft.username}
                onChange={(e) => setTurnDraft({ ...turnDraft, username: e.target.value })}
                placeholder="Логин"
                className="min-h-[44px] w-full rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <input
                id="turn-pass-input"
                type="password"
                autoComplete="off"
                value={turnDraft.credential}
                onChange={(e) => setTurnDraft({ ...turnDraft, credential: e.target.value })}
                placeholder="Пароль"
                className="min-h-[44px] w-full rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <button
              type="submit"
              className="min-h-[40px] rounded-full bg-teal-700 px-5 py-2 text-xs font-semibold text-white hover:bg-teal-600"
            >
              {savedTurn ? 'TURN сохранён' : 'Сохранить TURN'}
            </button>
          </div>
        )}
      </form>

      {/* Backup & Transfer (PWA <-> APK) */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Резервная копия и перенос в APK
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Сохраните ключ, контакты, настройки TURN/реле и текстовую историю, чтобы перенести всё без повторного сканирования QR.
          </p>
        </div>

        <input
          ref={importInputRef}
          type="file"
          accept="application/json,.json"
          onChange={handleImportFile}
          className="hidden"
        />

        <input
          type="password"
          autoComplete="new-password"
          value={backupPassword}
          onChange={(e) => setBackupPassword(e.target.value)}
          placeholder="Пароль для шифрования копии (рекомендуется)"
          className="min-h-[42px] w-full rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        />

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => void handleExportBackup()}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-600 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{backupPassword.trim() ? 'Экспорт с паролем' : 'Экспорт копии'}</span>
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Импорт копии</span>
          </button>
        </div>

        {backupStatus && (
          <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{backupStatus}</p>
        )}
        {backupError && (
          <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{backupError}</p>
        )}
      </div>

      {/* App Install & Key Reset */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Приложение и безопасность
        </h2>
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <PWAInstallButton />
          {notifPerm !== 'unsupported' && (
            <button
              type="button"
              onClick={async () => {
                const next = await requestNotificationPermission();
                setNotifPerm(next);
              }}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Bell className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
              <span>
                {notifPerm === 'granted'
                  ? 'Уведомления включены'
                  : notifPerm === 'denied'
                    ? 'Уведомления запрещены'
                    : 'Включить уведомления'}
              </span>
            </button>
          )}
          {routeMemoryCount > 0 && (
            <button
              type="button"
              onClick={onClearRouteMemory}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Сбросить маршруты ({routeMemoryCount})</span>
            </button>
          )}
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Сменить мой ключ</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onRegenerateKey();
                  setConfirmReset(false);
                }}
                className="inline-flex min-h-[42px] items-center rounded-full bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 whitespace-nowrap"
              >
                Подтвердить
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="inline-flex min-h-[42px] items-center rounded-full border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300 whitespace-nowrap"
              >
                Отмена
              </button>
            </div>
          )}
        </div>
      </div>

      {/* About & Version */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Info className="h-5 w-5 shrink-0 text-teal-700 dark:text-teal-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Ключ {APP_DISPLAY_VERSION}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Сборка {APP_BUILD_DATE} · {isStandalone ? 'Установленное приложение / APK' : 'Веб-версия (PWA)'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCheckUpdate}
            disabled={checkingUpdate}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border border-slate-200 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
            <span>Обновления</span>
          </button>
        </div>

        {updateStatus && (
          <p className="text-xs font-medium text-teal-700 dark:text-teal-400">{updateStatus}</p>
        )}

        {availableRelease && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-teal-50 p-3 dark:bg-teal-950/45">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-teal-900 dark:text-teal-200">
                Новая версия v{availableRelease.version}
              </p>
              <p className="text-[11px] text-teal-700 dark:text-teal-300/90">
                {availableRelease.apkUrl ? 'Готов APK-файл для установки поверх старого' : 'Откройте страницу релиза GitHub'}
              </p>
            </div>
            <a
              href={availableRelease.apkUrl || availableRelease.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-600 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{availableRelease.apkUrl ? 'Скачать APK' : 'Открыть релиз'}</span>
            </a>
          </div>
        )}
      </div>
    </div>
  );
};
