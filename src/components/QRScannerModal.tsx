import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ClipboardPaste, ImagePlus, X } from 'lucide-react';

interface QRScannerModalProps {
  title: string;
  subtitle: string;
  onScan: (value: string) => void;
  onClose: () => void;
}

interface NativeBarcodeDetector {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

type BarcodeDetectorCtor = new (options?: { formats: string[] }) => NativeBarcodeDetector;

function getBarcodeDetector(): NativeBarcodeDetector | null {
  try {
    const Ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
    if (!Ctor) return null;
    return new Ctor({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

export const QRScannerModal: React.FC<QRScannerModalProps> = ({
  title,
  subtitle,
  onScan,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [cameraError, setCameraError] = useState<string>('');
  const [decodeError, setDecodeError] = useState<string>('');
  const [manualText, setManualText] = useState<string>('');
  const [engineLabel, setEngineLabel] = useState<string>('');
  const scannedRef = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timerId = 0;
    let active = true;
    const detector = getBarcodeDetector();
    setEngineLabel(detector ? 'Аппаратный сканер' : 'Сканер jsQR');

    const startCamera = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        // Enable continuous autofocus if the device camera supports it
        const track = stream.getVideoTracks()[0];
        if (track && typeof track.applyConstraints === 'function') {
          track
            .applyConstraints({
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
            })
            .catch(() => {});
        }

        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();

        const scanFrame = async () => {
          if (!active || scannedRef.current) return;
          const v = videoRef.current;
          const c = canvasRef.current;

          if (v && c && v.readyState >= v.HAVE_CURRENT_DATA && v.videoWidth > 0) {
            // Try native BarcodeDetector first (Android Chrome reads dense QR codes much faster)
            if (detector) {
              try {
                const results = await detector.detect(v);
                const hit = results.find((r) => r.rawValue && r.rawValue.trim());
                if (hit && hit.rawValue) {
                  scannedRef.current = true;
                  onScan(hit.rawValue.trim());
                  return;
                }
              } catch {
                // Fall through to jsQR below
              }
            }

            // jsQR fallback with attemptBoth (handles glare/inverted reflections) and capped resolution
            const maxDim = 960;
            const scale = Math.min(1, maxDim / Math.max(v.videoWidth, v.videoHeight));
            c.width = Math.round(v.videoWidth * scale);
            c.height = Math.round(v.videoHeight * scale);
            const ctx = c.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, c.width, c.height);
              const imgData = ctx.getImageData(0, 0, c.width, c.height);
              const code = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'attemptBoth',
              });
              if (code && code.data) {
                scannedRef.current = true;
                onScan(code.data.trim());
                return;
              }
            }
          }

          if (active && !scannedRef.current) {
            timerId = window.setTimeout(scanFrame, 120);
          }
        };

        timerId = window.setTimeout(scanFrame, 180);
      } catch {
        setCameraError(
          'Камера недоступна или нет разрешения. Загрузите фото QR или вставьте ключ вручную.'
        );
      }
    };

    startCamera();

    return () => {
      active = false;
      if (timerId) window.clearTimeout(timerId);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [onScan]);

  const handleDecodeImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDecodeError('');

    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Не удалось открыть изображение.'));
        el.src = url;
      });

      const detector = getBarcodeDetector();
      if (detector) {
        try {
          const res = await detector.detect(img);
          const hit = res.find((r) => r.rawValue && r.rawValue.trim());
          if (hit && hit.rawValue) {
            scannedRef.current = true;
            onScan(hit.rawValue.trim());
            return;
          }
        } catch {
          // fallback to jsQR
        }
      }

      const canvas = document.createElement('canvas');
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Не удалось обработать фото.');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imgData.data, imgData.width, imgData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (code && code.data) {
        scannedRef.current = true;
        onScan(code.data.trim());
      } else {
        setDecodeError('На этом фото QR-код не найден. Попробуйте скриншот или вставьте ключ текстом.');
      }
    } catch {
      setDecodeError('Не удалось распознать изображение.');
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualText.trim();
    if (!cleaned) return;
    onScan(cleaned);
  };

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        setManualText(text.trim());
      }
    } catch {
      // Clipboard read denied
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 pb-safe shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {title}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть сканер"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 relative overflow-hidden rounded-2xl bg-slate-950 aspect-[4/3] flex items-center justify-center">
          {!cameraError ? (
            <>
              <video
                ref={videoRef}
                muted
                playsInline
                className="h-full w-full object-cover"
              />
              <canvas ref={canvasRef} className="hidden" />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-48 w-48 rounded-2xl border-2 border-teal-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.3)]" />
              </div>
              {engineLabel && (
                <span className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/60 px-2 py-0.5 text-[10px] text-white/85">
                  {engineLabel}
                </span>
              )}
            </>
          ) : (
            <div className="flex flex-col items-center gap-2 px-6 text-center text-slate-300">
              <Camera className="h-8 w-8 text-slate-400" />
              <p className="text-xs leading-relaxed">{cameraError}</p>
            </div>
          )}
        </div>

        <div className="mt-3 flex items-center justify-between gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleDecodeImageFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <ImagePlus className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <span>Выбрать фото или скриншот QR</span>
          </button>
        </div>

        {decodeError && (
          <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{decodeError}</p>
        )}

        <form onSubmit={handleManualSubmit} className="mt-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="manual-key-input"
              className="text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Или вставьте ключ вручную (K1Z / K2Z)
            </label>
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
              id="manual-key-input"
              type="text"
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder="K1Z:... или K2Z:..."
              className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={!manualText.trim()}
              className="min-h-[44px] shrink-0 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-teal-600 disabled:opacity-40 whitespace-nowrap"
            >
              Применить
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
