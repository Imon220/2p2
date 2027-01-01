export type UpdateCheckResult = 'updated' | 'up-to-date' | 'unsupported';

export interface GitHubReleaseInfo {
  version: string;
  tagName: string;
  releaseUrl: string;
  apkUrl?: string;
  isNewer: boolean;
}

const GITHUB_RELEASES_API = 'https://api.github.com/repos/Imon220/2p2/releases/latest';

function parseSemver(v: string): number[] {
  return v
    .replace(/^v/i, '')
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map((n) => Number.parseInt(n, 10) || 0);
}

export function isVersionNewer(candidate: string, current: string): boolean {
  const a = parseSemver(candidate);
  const b = parseSemver(current);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

export async function checkLatestGitHubRelease(
  currentVersion: string
): Promise<GitHubReleaseInfo | null> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);
    const res = await fetch(GITHUB_RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    };
    const tagName = data.tag_name || '';
    if (!tagName) return null;
    const version = tagName.replace(/^v/i, '');
    const apkAsset = (data.assets || []).find((a) =>
      (a.name || '').toLowerCase().endsWith('.apk')
    );
    return {
      version,
      tagName,
      releaseUrl: data.html_url || `https://github.com/Imon220/2p2/releases/tag/${tagName}`,
      apkUrl: apkAsset?.browser_download_url,
      isNewer: isVersionNewer(version, currentVersion),
    };
  } catch {
    return null;
  }
}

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
