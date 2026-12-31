import { useCallback, useEffect, useRef, useState } from 'react';

interface UsePullToRefreshOptions {
  enabled?: boolean;
  threshold?: number;
  maxPull?: number;
  onRefresh: () => Promise<void> | void;
}

export function usePullToRefresh<T extends HTMLElement>({
  enabled = true,
  threshold = 64,
  maxPull = 112,
  onRefresh,
}: UsePullToRefreshOptions) {
  const containerRef = useRef<T | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const startYRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const pullingRef = useRef(false);
  const distanceRef = useRef(0);
  const refreshingRef = useRef(false);
  const onRefreshRef = useRef(onRefresh);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    refreshingRef.current = isRefreshing;
  }, [isRefreshing]);

  const reset = useCallback(() => {
    startYRef.current = null;
    startXRef.current = null;
    pullingRef.current = false;
    distanceRef.current = 0;
    setPullDistance(0);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !enabled) return;

    const onTouchStart = (e: TouchEvent) => {
      if (refreshingRef.current || e.touches.length !== 1) return;
      if (el.scrollTop > 2) {
        startYRef.current = null;
        return;
      }
      startYRef.current = e.touches[0].clientY;
      startXRef.current = e.touches[0].clientX;
      pullingRef.current = false;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (refreshingRef.current || startYRef.current === null || startXRef.current === null) return;
      if (e.touches.length !== 1) {
        reset();
        return;
      }
      const dy = e.touches[0].clientY - startYRef.current;
      const dx = e.touches[0].clientX - startXRef.current;

      if (!pullingRef.current) {
        if (dy < 8) {
          if (dy < -6) startYRef.current = null;
          return;
        }
        if (Math.abs(dx) > Math.abs(dy)) {
          startYRef.current = null;
          return;
        }
        if (el.scrollTop > 2) {
          startYRef.current = null;
          return;
        }
        pullingRef.current = true;
      }

      if (dy <= 0) {
        distanceRef.current = 0;
        setPullDistance(0);
        return;
      }

      if (e.cancelable) {
        e.preventDefault();
      }
      // Smooth rubber-band damping
      const damped = Math.min(maxPull, dy * 0.52);
      distanceRef.current = damped;
      setPullDistance(damped);
    };

    const finishPull = async () => {
      if (!pullingRef.current) {
        startYRef.current = null;
        startXRef.current = null;
        return;
      }
      const reached = distanceRef.current >= threshold;
      startYRef.current = null;
      startXRef.current = null;
      pullingRef.current = false;

      if (reached && !refreshingRef.current) {
        refreshingRef.current = true;
        setIsRefreshing(true);
        setPullDistance(threshold * 0.8);
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(12);
          }
        } catch {
          // ignore
        }
        const started = Date.now();
        try {
          await onRefreshRef.current();
        } catch {
          // ignore
        } finally {
          const elapsed = Date.now() - started;
          const remaining = Math.max(0, 650 - elapsed);
          window.setTimeout(() => {
            refreshingRef.current = false;
            setIsRefreshing(false);
            distanceRef.current = 0;
            setPullDistance(0);
          }, remaining);
        }
      } else {
        distanceRef.current = 0;
        setPullDistance(0);
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', finishPull, { passive: true });
    el.addEventListener('touchcancel', reset, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', finishPull);
      el.removeEventListener('touchcancel', reset);
    };
  }, [enabled, maxPull, reset, threshold]);

  return {
    containerRef,
    pullDistance,
    isRefreshing,
    isReady: pullDistance >= threshold,
    progress: Math.min(1, pullDistance / threshold),
  };
}
