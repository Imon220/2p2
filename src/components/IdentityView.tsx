import React, { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Moon, RefreshCw, Sun } from 'lucide-react';
import type { Identity } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface IdentityViewProps {
  identity: Identity;
  isDark: boolean;
  onToggleTheme: () => void;
  onUpdateName: (name: string) => void;
  onRegenerateKey: () => void;
}

export const IdentityView: React.FC<IdentityViewProps> = ({
  identity,
  isDark,
  onToggleTheme,
  onUpdateName,
  onRegenerateKey,
}) => {
  const [nameInput, setNameInput] = useState(identity.displayName);
  const [savedName, setSavedName] = useState(false);
  const [copiedFp, setCopiedFp] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    setNameInput(identity.displayName);
  }, [identity.displayName]);

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateName(nameInput);
    setSavedName(true);
    window.setTimeout(() => setSavedName(false), 1600);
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

      {/* Install on Android / iPhone */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Установка как приложение на Android
        </h2>
        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Это PWA-приложение устанавливается на рабочий экран Android прямо из Chrome без APK-файлов и работает даже без интернета (в локальной Wi-Fi сети).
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
