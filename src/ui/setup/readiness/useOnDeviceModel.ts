import { useCallback, useEffect, useRef, useState } from 'react';
import type { OnDeviceState, Services } from '@/contracts';
import { errorText } from '@/ui/components/errorText';
import { useMountedRef, usePolling } from '@/ui/components/hooks';

export interface OnDeviceModel {
  /** Last answer of the probe (the app's last known state until the first probe returns). */
  state: OnDeviceState;
  /**
   * The first probe of this visit is still out and the last known state could be stale. The app
   * starts with 'not_responding' before its own startup probe returns, so that state must not be
   * shown as a fact yet. 'available' and 'unsupported' are trusted at once.
   */
  checking: boolean;
  /** A probe started by "Retry" / "Check again" is running. */
  refreshing: boolean;
  /** A download started from this screen is running. */
  downloading: boolean;
  /** 0–1 while downloading; null before the first progress event. */
  fraction: number | null;
  error: string | null;
  /** Call from a click: the browser only starts the download on a user gesture. */
  download(): void;
  refresh(): void;
}

type ModelServices = Pick<Services, 'onDevice' | 'refreshOnDevice' | 'readiness' | 'ai'>;

/** How often to re-probe while a download we did not start (another tab, an earlier visit) is running. */
const FOREIGN_DOWNLOAD_POLL_MS = 4000;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function useOnDeviceModel(services: ModelServices): OnDeviceModel {
  const mounted = useMountedRef();
  const [state, setState] = useState<OnDeviceState>(() => services.onDevice());
  const [firstProbeDone, setFirstProbeDone] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [fraction, setFraction] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // One user-started operation at a time; a ref so two clicks in one tick cannot both pass.
  const busy = useRef(false);

  // Probes can overlap (mount, polling, a click). Only the newest one may set what is shown.
  const probeSeq = useRef(0);

  const probe = useCallback(async (): Promise<OnDeviceState> => {
    probeSeq.current += 1;
    const seq = probeSeq.current;
    let next: OnDeviceState;
    try {
      next = await services.refreshOnDevice();
    } catch {
      next = 'not_responding';
    }
    if (mounted.current && seq === probeSeq.current) {
      setState(next);
      // An earlier failure is history once the model is there.
      if (next === 'available') setError(null);
    }
    return next;
  }, [services, mounted]);

  useEffect(() => {
    void probe().finally(() => { if (mounted.current) setFirstProbeDone(true); });
  }, [probe, mounted]);

  usePolling(state === 'downloading' && !downloading, probe, FOREIGN_DOWNLOAD_POLL_MS);

  const refresh = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    setRefreshing(true);
    setError(null);
    void probe().finally(() => {
      busy.current = false;
      if (mounted.current) setRefreshing(false);
    });
  }, [probe, mounted]);

  const download = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    setDownloading(true);
    setFraction(null);
    setError(null);
    const work = async (): Promise<void> => {
      try {
        await services.readiness.downloadOnDevice((value) => {
          if (mounted.current) setFraction(clamp01(value));
        });
      } catch (err) {
        if (mounted.current) {
          setError(`The download did not finish (${errorText(err)}). Check your connection and free disk space, then try again.`);
        }
        // Show what the browser reports now: it may still be downloading in the background.
        await probe();
        return;
      }
      const next = await probe();
      if (next === 'available') {
        // The first on-device call after a download is cold; warm it before the interview starts.
        void services.ai.warmUp().catch(() => undefined);
      } else if (mounted.current) {
        setError('The download finished, but the browser has not reported the model as ready yet. Check again in a moment.');
      }
    };
    void work().finally(() => {
      busy.current = false;
      if (mounted.current) {
        setDownloading(false);
        setFraction(null);
      }
    });
  }, [services, probe, mounted]);

  const checking = !firstProbeDone && state !== 'available' && state !== 'unsupported';
  return { state, checking, refreshing, downloading, fraction, error, download, refresh };
}
