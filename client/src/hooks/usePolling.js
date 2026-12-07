import { useCallback, useEffect, useRef } from 'react';
import { POLLING_INTERVALS_MS } from '../config/constants';

/**
 * Visibility-aware polling hook.
 * - Executes immediately when enabled or when deps change.
 * - Repeats at intervalMs while enabled and tab is visible.
 * - Aborts stale in-flight requests on dependency changes/unmount.
 * - Skips overlapping ticks while a request for the current generation is running.
 */
export function usePolling(
  fetcher,
  {
    intervalMs = POLLING_INTERVALS_MS.NORMAL_MONITORING,
    enabled = true,
    deps = [],
  } = {}
) {
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const generationRef = useRef(0);
  const inFlightRef = useRef(false);
  const abortRef = useRef(null);

  const runTick = useCallback(async ({ force = false } = {}) => {
    if (!enabled) return;
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden'
    ) {
      return;
    }
    if (inFlightRef.current && !force) {
      return;
    }

    if (force && abortRef.current) {
      abortRef.current.abort();
    }

    const controller = new AbortController();
    abortRef.current = controller;
    const currentGen = generationRef.current;
    inFlightRef.current = true;

    try {
      await fetcherRef.current({
        signal: controller.signal,
        isStale: () =>
          controller.signal.aborted || generationRef.current !== currentGen,
      });
    } finally {
      if (generationRef.current === currentGen) {
        inFlightRef.current = false;
      }
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [enabled]);

  useEffect(() => {
    generationRef.current += 1;
    inFlightRef.current = false;

    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }

    if (!enabled) {
      return undefined;
    }

    let timerId = null;

    const clearTimer = () => {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
    };

    const startTimer = () => {
      clearTimer();
      if (intervalMs > 0) {
        timerId = window.setInterval(() => {
          runTick({ force: false });
        }, intervalMs);
      }
    };

    if (
      typeof document === 'undefined' ||
      document.visibilityState !== 'hidden'
    ) {
      runTick({ force: true });
      startTimer();
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        clearTimer();
        if (abortRef.current) {
          abortRef.current.abort();
          abortRef.current = null;
        }
        inFlightRef.current = false;
      } else {
        runTick({ force: true });
        startTimer();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      generationRef.current += 1;
      clearTimer();
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, intervalMs, runTick, ...deps]);

  return {
    triggerNow: useCallback(() => runTick({ force: true }), [runTick]),
  };
}

export default usePolling;
