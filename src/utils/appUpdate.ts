export type UpdateCheckResult = 'updated' | 'up-to-date' | 'unsupported';

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return 'unsupported';
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return 'unsupported';
    await reg.update();

    if (reg.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      window.setTimeout(() => window.location.reload(), 300);
      return 'updated';
    }

    if (reg.installing) {
      return await new Promise<UpdateCheckResult>((resolve) => {
        const worker = reg.installing!;
        const timer = window.setTimeout(() => resolve('up-to-date'), 4000);
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            window.clearTimeout(timer);
            worker.postMessage({ type: 'SKIP_WAITING' });
            window.setTimeout(() => window.location.reload(), 300);
            resolve('updated');
          } else if (worker.state === 'redundant') {
            window.clearTimeout(timer);
            resolve('up-to-date');
          }
        });
      });
    }

    return 'up-to-date';
  } catch {
    return 'up-to-date';
  }
}

export function isRunningAsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    nav.standalone === true ||
    window.location.protocol === 'capacitor:' ||
    window.location.protocol === 'file:'
  );
}
