import { useCallback, useEffect, useRef, useState } from 'react';
import type { OnDeviceState, Readiness as AiReadiness } from '@/contracts';
import { withDeadline } from '@/ui/components/deadline';
import { errorText } from '@/ui/components/errorText';
import { useMountedRef, usePolling } from '@/ui/components/hooks';

/** Can Gemini Nano take audio here: what the Nano speech engine needs, on top of the model itself. */
export interface NanoAudio {
  /** null while not known: the model is not ready yet, or the first check is out. */
  state: OnDeviceState | null;
  /** A check started by "Retry" or "Check again" is running. */
  refreshing: boolean;
  /** A download started from this screen is running. */
  downloading: boolean;
  /** 0–1 while downloading; null before the first progress event. */
  fraction: number | null;
  error: string | null;
  /** Call from a click: Chrome starts a download only on a user gesture. */
  download(): void;
  refresh(): void;
}

/** A check that has not answered after this long reads as 'not_responding', with Retry. */
export const AUDIO_CHECK_TIMEOUT_MS = 15000;
const FOREIGN_DOWNLOAD_POLL_MS = 4000;

/** Asked once the model itself is available, and again after a download or on request. */
export function useNanoAudio(
  readiness: Pick<AiReadiness, 'onDeviceAudio' | 'downloadOnDeviceAudio'>, model: OnDeviceState,
): NanoAudio {
  const mounted = useMountedRef();
  const [state, setState] = useState<OnDeviceState | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [fraction, setFraction] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  // Only the newest check may set the state.
  const seq = useRef(0);
  const modelReady = model === 'available';

  const probe = useCallback(async (): Promise<OnDeviceState> => {
    const id = ++seq.current;
    let answer: OnDeviceState;
    try {
      answer = await withDeadline(readiness.onDeviceAudio(), AUDIO_CHECK_TIMEOUT_MS, 'The audio input check');
    } catch {
      answer = 'not_responding';
    }
    if (mounted.current && seq.current === id) setState(answer);
    return answer;
  }, [readiness, mounted]);

  useEffect(() => {
    if (!modelReady) {
      seq.current += 1;
      setState(null);
      return;
    }
    void probe();
  }, [modelReady, probe]);

  useEffect(() => {
    if (state === 'available') setError(null);
  }, [state]);

  usePolling(modelReady && state === 'downloading' && !downloading, probe, FOREIGN_DOWNLOAD_POLL_MS);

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
    let started: Promise<void>;
    try {
      started = readiness.downloadOnDeviceAudio((value) => {
        if (mounted.current) setFraction(Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);
      });
    } catch (err) {
      started = Promise.reject(err);
    }
    void started
      .then(async () => {
        const after = await probe();
        if (mounted.current && after !== 'available') {
          setError('The download finished, but Chrome has not reported audio input as ready yet. Check again in a moment.');
        }
      }, async (err: unknown) => {
        const after = await probe();
        if (mounted.current && after !== 'available') {
          setError(`The download did not finish (${errorText(err)}). Check your connection and free disk space, then try again.`);
        }
      })
      .finally(() => {
        busy.current = false;
        if (mounted.current) {
          setDownloading(false);
          setFraction(null);
        }
      });
  }, [readiness, probe, mounted]);

  return { state: modelReady ? state : null, refreshing, downloading, fraction, error, download, refresh };
}
