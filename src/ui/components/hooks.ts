import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from './errorText';

/**
 * True between mount and unmount. Async work checks it before touching state. Declare it before
 * the effects that start that work: effects run in order, so the flag is already set for them.
 */
export function useMountedRef(): { readonly current: boolean } {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  return mounted;
}

export interface AsyncAction<A extends unknown[]> {
  /** Starts the action unless it is already running. Never rejects: failures land in `error`. */
  run(...args: A): Promise<void>;
  busy: boolean;
  /** Plain-words reason of the last failure; cleared when the action starts again. */
  error: string | null;
  clearError(): void;
}

/**
 * Wraps one user-triggered async action: it cannot be double-fired, it reports that it is running,
 * a rejection becomes readable text instead of an unhandled rejection, and nothing is set after unmount.
 */
export function useAsyncAction<A extends unknown[]>(action: (...args: A) => Promise<void>): AsyncAction<A> {
  const mounted = useMountedRef();
  const latest = useRef(action);
  latest.current = action;
  // A ref, not state: two clicks in the same tick must both see the first one's claim.
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (...args: A): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await latest.current(...args);
    } catch (err) {
      if (mounted.current) setError(errorText(err));
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }, [mounted]);

  const clearError = useCallback(() => setError(null), []);
  return { run, busy, error, clearError };
}

/**
 * Calls `tick` every `everyMs` while `active`. A tick that is still running is not started again,
 * and the timer is cleared on unmount or when `active` turns false.
 */
export function usePolling(active: boolean, tick: () => Promise<unknown>, everyMs: number): void {
  const latest = useRef(tick);
  latest.current = tick;
  useEffect(() => {
    if (!active) return undefined;
    let inFlight = false;
    const timer = setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      // Started inside a promise chain, so a tick that throws before returning counts as a failed
      // tick too and cannot leave the flag set for good.
      Promise.resolve().then(() => latest.current()).catch(() => undefined).finally(() => { inFlight = false; });
    }, everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs]);
}
