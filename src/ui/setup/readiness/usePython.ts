import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CodeRunner, RunnerStatus } from '@/contracts';
import { errorText } from '@/ui/components/errorText';
import { useMountedRef } from '@/ui/components/hooks';

export interface PythonState {
  status: RunnerStatus;
  /** Loading failed: the runner says so, or preload() rejected and Python is not usable. */
  failed: boolean;
  /** Why loading failed, when the runner said why. */
  error: string | null;
  retrying: boolean;
  retry(): void;
}

/**
 * Starts loading Python as soon as Setup opens, so the first Run in the room is instant.
 * The runner belongs to the app and outlives this screen: nothing is disposed here.
 */
export function usePython(runner: Pick<CodeRunner, 'status' | 'onStatus' | 'preload'>): PythonState {
  const mounted = useMountedRef();
  const subscribe = useCallback((notify: () => void) => runner.onStatus(() => notify()), [runner]);
  const status = useSyncExternalStore(subscribe, () => runner.status, () => runner.status);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const retryRunning = useRef(false);

  // No guard here: preload() is idempotent, so a second call just joins the load in progress.
  const load = useCallback(async (): Promise<void> => {
    try {
      await runner.preload();
      if (mounted.current) setError(null);
    } catch (err) {
      if (mounted.current) setError(errorText(err));
    }
  }, [runner, mounted]);

  useEffect(() => { void load(); }, [load]);

  const retry = useCallback(() => {
    if (retryRunning.current) return;
    retryRunning.current = true;
    setRetrying(true);
    setError(null);
    void load().finally(() => {
      retryRunning.current = false;
      if (mounted.current) setRetrying(false);
    });
  }, [load, mounted]);

  const usable = status === 'ready' || status === 'running';
  const failed = status === 'error' || (error !== null && !usable && !retrying);
  return { status, failed, error, retrying, retry };
}
