import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Share2 } from 'lucide-react';

interface QRCodeCardProps {
  value: string;
  label: string;
  hint?: string;
}

export const QRCodeCard: React.FC<QRCodeCardProps> = ({ value, label, hint }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [copied, setCopied] = useState(false);

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !value) return;
    QRCode.toCanvas(
      canvas,
      value,
      {
        width: 320,
        margin: 4, // generous quiet zone improves phone camera scanning reliability
        errorCorrectionLevel: 'L',
        color: {
          dark: '#000000',
          light: '#FFFFFF',
        },
      },
      () => {}
    );
  }, [value]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored
    }
  };

  const handleShare = async () => {
    try {
      await navigator.share({
        title: 'Ключ подключения «Ключ»',
        text: value,
      });
    } catch {
      // Share cancelled
    }
  };

  return (
    <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 text-center">
        {label}
      </p>
      {hint && (
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 text-center max-w-xs">
          {hint}
        </p>
      )}

      <div className="mt-4 rounded-xl bg-white p-2 ring-1 ring-slate-200">
        <canvas
          ref={canvasRef}
          className="block h-[264px] w-[264px] sm:h-[300px] sm:w-[300px]"
        />
      </div>

      <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400 text-center">
        Прибавьте яркость экрана, если камера плохо ловит QR
      </p>

      <div className="mt-3 flex w-full items-center gap-2">
        <input
          type="text"
          readOnly
          value={value}
          aria-label="Текстовый ключ подключения"
          className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-xs text-slate-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
        />
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-medium text-white transition hover:bg-slate-800 active:scale-[0.98] dark:bg-teal-600 dark:hover:bg-teal-500 whitespace-nowrap"
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          <span>{copied ? 'Готово' : 'Копия'}</span>
        </button>
        {canShare && (
          <button
            type="button"
            onClick={handleShare}
            aria-label="Поделиться ключом"
            title="Отправить ключ текстом"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-100 active:scale-[0.98] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Share2 className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
};
