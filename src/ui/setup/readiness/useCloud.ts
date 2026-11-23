import { useCallback, useEffect, useRef, useState } from 'react';
import type { Services } from '@/contracts';
import { useMountedRef } from '@/ui/components/hooks';

export type CloudStatus = 'offline' | 'checking' | 'ok' | 'down';

export interface CloudState {
  status: CloudStatus;
  retry(): void;
}

/** A check that has not answered after this long is shown as "not reachable", with Retry. */
export const CLOUD_CHECK_TIMEOUT_MS = 15000;

/**
 * Whether Firebase can be reached from here (`readiness.cloud()` asks for an App Check token and
 * makes no model request). It says nothing about whether the cloud model will answer later.
 * Checked when Setup opens, when the network comes back, and on Retry: never on a timer.
 */
export function useCloud(services: Pick<Services, 'readiness' | 'online'>, online: boolean): CloudState {
  const mounted = useMountedRef();
  const [reachable, setReachable] = useState<boolean | null>(null);
  // The newest check started; only its answer may be shown.
  const seq = useRef(0);
  // The check still being waited for, if any (overlapping callers share it: the mount effect
  // runs twice in React's strict mode, and Retry can be clicked twice).
  const waitingFor = useRef<number | null>(null);
  const deadline = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopWaiting = useCallback(() => {
    waitingFor.current = null;
    if (deadline.current !== null) clearTimeout(deadline.current);
    deadline.current = null;
  }, []);

  const check = useCallback((): void => {
    if (waitingFor.current !== null) return;
    seq.current += 1;
    const id = seq.current;
    waitingFor.current = id;
    const settle = (ok: boolean): void => {
      if (waitingFor.current === id) stopWaiting();
      // An answer from before the network dropped, or from before a newer check, says nothing about now.
      if (seq.current !== id || !mounted.current || !services.online()) return;
      setReachable(ok);
    };
    // After the deadline the row stops spinning and Retry works; a late answer is still believed.
    deadline.current = setTimeout(() => settle(false), CLOUD_CHECK_TIMEOUT_MS);
    let asked: Promise<boolean>;
    try {
      asked = Promise.resolve(services.readiness.cloud());
    } catch {
      asked = Promise.resolve(false);
    }
    asked.then((ok) => settle(ok === true), () => settle(false));
  }, [services, mounted, stopWaiting]);

  useEffect(() => {
    if (!online) {
      // Whatever is still out was asked before the network dropped: abandon it.
      seq.current += 1;
      stopWaiting();
      setReachable(null);
      return;
    }
    check();
  }, [online, check, stopWaiting]);

  useEffect(() => stopWaiting, [stopWaiting]);

  const retry = useCallback(() => {
    if (!services.online() || waitingFor.current !== null) return;
    setReachable(null);
    check();
  }, [services, check]);

  const status: CloudStatus = !online ? 'offline' : reachable === null ? 'checking' : reachable ? 'ok' : 'down';
  return { status, retry };
}
