import { useCallback, useEffect, useRef, useState } from 'react';
import type { Services } from '@/contracts';
import { useMountedRef } from '@/ui/components/hooks';

export type CloudStatus = 'offline' | 'checking' | 'ok' | 'down';

export interface CloudState {
  status: CloudStatus;
  retry(): void;
}

/**
 * Whether cloud Gemini answers right now. The check is a real (tiny) cloud call, so it runs once
 * when Setup opens, again when the network comes back, and on Retry: never on a timer.
 */
export function useCloud(services: Pick<Services, 'readiness' | 'online'>, online: boolean): CloudState {
  const mounted = useMountedRef();
  const [reachable, setReachable] = useState<boolean | null>(null);
  // Shared by overlapping callers (the mount effect runs twice in React's strict mode).
  const inFlight = useRef<Promise<void> | null>(null);

  const check = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current;
    const work = (async () => {
      let ok = false;
      try {
        ok = await services.readiness.cloud();
      } catch {
        ok = false;
      }
      inFlight.current = null;
      // A result that arrives after the network dropped says nothing about now.
      if (mounted.current && services.online()) setReachable(ok);
    })();
    inFlight.current = work;
    return work;
  }, [services, mounted]);

  useEffect(() => {
    if (!online) {
      setReachable(null);
      return;
    }
    void check();
  }, [online, check]);

  const retry = useCallback(() => {
    if (!services.online() || inFlight.current) return;
    setReachable(null);
    void check();
  }, [services, check]);

  const status: CloudStatus = !online ? 'offline' : reachable === null ? 'checking' : reachable ? 'ok' : 'down';
  return { status, retry };
}
