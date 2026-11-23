import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { OnDeviceState, Services } from '@/contracts';
import { withDeadline } from '@/ui/components/deadline';
import { errorText } from '@/ui/components/errorText';
import { useMountedRef, usePolling } from '@/ui/components/hooks';

export interface OnDeviceModel {
  /**
   * What the app knows right now: the same value it routes private data by and hands to the
   * interview. Setup never keeps a copy of its own, so the screen cannot say one thing while the
   * app does another.
   */
  state: OnDeviceState;
  /**
   * Nothing is known yet. The app starts with 'not_responding' as a placeholder until a probe has
   * answered, so that one state is not shown as a fact before a probe has returned on this page.
   * Every other state is a real answer and is shown at once.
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

type ModelServices = Pick<Services, 'onDevice' | 'onOnDevice' | 'refreshOnDevice' | 'readiness' | 'ai'>;

/**
 * A probe that has not answered after this long is treated as answered with whatever the app knows
 * ('not_responding' at start-up), so the row offers Retry and cloud mode instead of spinning. The AI
 * layer gives up sooner on its own; this only covers a probe that never settles at all.
 */
export const MODEL_CHECK_TIMEOUT_MS = 15000;

/** How often to re-probe while a download we did not start (another tab, an earlier visit) is running. */
const FOREIGN_DOWNLOAD_POLL_MS = 4000;

/**
 * Service bundles for which a probe has answered since the page loaded. From then on the app's
 * state is a real answer, also when Setup opens again after an interview: without this, a real
 * 'not_responding' would look like the start-up placeholder every time, and the screen would sit
 * on "Checking…" for as long as the browser's own check takes to give up.
 */
const answeredOnce = new WeakSet<object>();

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function useOnDeviceModel(services: ModelServices): OnDeviceModel {
  const mounted = useMountedRef();
  const subscribe = useCallback((notify: () => void) => services.onOnDevice(() => notify()), [services]);
  const read = useCallback(() => services.onDevice(), [services]);
  const state = useSyncExternalStore(subscribe, read, read);
  const [firstProbeDone, setFirstProbeDone] = useState(() => answeredOnce.has(services));
  const [refreshing, setRefreshing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [fraction, setFraction] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // One user-started operation at a time; a ref so two clicks in one tick cannot both pass.
  const busy = useRef(false);

  // An earlier failure is history once the model is there, whoever found out.
  useEffect(() => {
    if (state === 'available') setError(null);
  }, [state]);

  /** Asks the app to look again. What is shown follows the app's state, not this answer. */
  const probe = useCallback(async (): Promise<OnDeviceState> => {
    try {
      return await withDeadline(services.refreshOnDevice(), MODEL_CHECK_TIMEOUT_MS, 'The on-device model check');
    } catch {
      // refreshOnDevice is not meant to reject or hang; if it does, the last known state stays on
      // screen, and a late answer still reaches it through onOnDevice.
      return services.onDevice();
    }
  }, [services]);

  useEffect(() => {
    void probe().finally(() => {
      answeredOnce.add(services);
      if (mounted.current) setFirstProbeDone(true);
    });
  }, [probe, services, mounted]);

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
        // Look first: the browser may have finished the download despite the error, and then
        // there is nothing to report.
        const after = await probe();
        if (mounted.current && after !== 'available') {
          setError(`The download did not finish (${errorText(err)}). Check your connection and free disk space, then try again.`);
        }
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

  const checking = !firstProbeDone && state === 'not_responding';
  return { state, checking, refreshing, downloading, fraction, error, download, refresh };
}
