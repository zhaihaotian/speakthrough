import { useCallback, useEffect, useRef, useState } from 'react';
import type { ZhHelp, ZhHelpAvailability } from '@/contracts';
import { withDeadline } from '@/ui/components/deadline';
import { errorText } from '@/ui/components/errorText';
import { useMountedRef, usePolling } from '@/ui/components/hooks';

export type ZhStatus =
  | 'checking'
  | 'ready'        // speech pack and translator both on this device
  | 'typed_only'   // translator ready, but no on-device Chinese speech: typed Chinese still works
  | 'installable'
  | 'installing'
  | 'unavailable'; // no on-device translator in this browser (or the check failed)

export interface ZhPack {
  status: ZhStatus;
  busy: boolean;
  /** 0–1 during an install started here; null before the first progress event. */
  fraction: number | null;
  error: string | null;
  install(): void;
}

/** The browser answers this in milliseconds when it answers at all. */
export const ZH_CHECK_TIMEOUT_MS = 10000;

function toStatus(a: ZhHelpAvailability): ZhStatus {
  if (a.translator === 'unavailable') return 'unavailable';
  if (a.translator === 'available' && a.speech === 'available') return 'ready';
  if (a.translator === 'available' && a.speech === 'unavailable') return 'typed_only';
  if (a.translator === 'downloadable' || a.speech === 'downloadable') return 'installable';
  return 'installing';
}

export function useZhPack(zh: Pick<ZhHelp, 'availability' | 'install'>): ZhPack {
  const mounted = useMountedRef();
  const [status, setStatus] = useState<ZhStatus>('checking');
  const [busy, setBusy] = useState(false);
  const [fraction, setFraction] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  const check = useCallback(async (): Promise<ZhStatus> => {
    let next: ZhStatus;
    try {
      next = toStatus(await withDeadline(zh.availability(), ZH_CHECK_TIMEOUT_MS, 'The Chinese help check'));
    } catch {
      // Chinese help is optional: a check that failed or never answered is the same to the user
      // as "not available here".
      next = 'unavailable';
    }
    if (mounted.current) {
      setStatus(next);
      if (next === 'ready' || next === 'typed_only') setError(null);
    }
    return next;
  }, [zh, mounted]);

  useEffect(() => { void check(); }, [check]);

  usePolling(status === 'installing' && !busy, check, 3000);

  const install = useCallback(() => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFraction(null);
    setError(null);
    const work = async (): Promise<void> => {
      let reason: string | null = null;
      try {
        await zh.install((value) => {
          if (mounted.current && Number.isFinite(value)) setFraction(Math.min(1, Math.max(0, value)));
        });
      } catch (err) {
        reason = errorText(err);
      }
      const next = await check();
      if (!mounted.current || next === 'ready' || next === 'typed_only') return;
      // Still not there: say so even when install() itself did not complain, or the click looks ignored.
      if (reason !== null || next === 'installable') {
        const why = reason === null ? '' : ` (${reason})`;
        setError(`Chinese help did not install${why}. You can try again, or practice without it.`);
      }
    };
    void work().finally(() => {
      running.current = false;
      if (mounted.current) {
        setBusy(false);
        setFraction(null);
      }
    });
  }, [zh, check, mounted]);

  return { status, busy, fraction, error, install };
}
