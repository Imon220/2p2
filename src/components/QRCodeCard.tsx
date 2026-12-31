import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy } from 'lucide-react';

interface QRCodeCardProps {
  value: string;
  label: string;
  hint?: string;
}

export const QRCodeCard: React.FC<QRCodeCardProps> = ({ value, label, hint }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !value) return;
    QRCode.toCanvas(
      canvas,
      value,
      {
        width: 248,
        margin: 2,
        errorCorrectionLevel: 'L',
        color: {
          dark: '#0B1016',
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

      <div className="mt-4 rounded-xl bg-white p-2.5 ring-1 ring-slate-200/80">
        <canvas ref={canvasRef} className="block h-[220px] w-[220px] sm:h-[248px] sm:w-[248px]" />
      </div>

      <div className="mt-4 flex w-full items-center gap-2">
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
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-slate-800 active:scale-[0.98] dark:bg-teal-600 dark:hover:bg-teal-500 whitespace-nowrap"
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          <span>{copied ? 'Скопировано' : 'Копировать'}</span>
        </button>
      </div>
    </div>
  );
};
