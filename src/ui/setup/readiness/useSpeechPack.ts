import { useCallback, useEffect, useRef, useState } from 'react';
import type { SpeechAvailability, SpeechInput } from '@/contracts';
import { withDeadline } from '@/ui/components/deadline';
import { errorText } from '@/ui/components/errorText';
import { useMountedRef, usePolling } from '@/ui/components/hooks';

export type SpeechStatus =
  | 'checking'
  | 'ready'         // recognised on this device
  | 'installable'   // the on-device English pack can be downloaded
  | 'installing'
  | 'online'        // recognition works, but only through the browser's online service
  | 'unsupported'   // no speech recognition at all: type instead
  | 'unknown';      // the check itself failed

export interface SpeechPack {
  status: SpeechStatus;
  /** An install or re-check started from this screen is running. */
  busy: boolean;
  error: string | null;
  install(): void;
  recheck(): void;
}

function toStatus(availability: SpeechAvailability): SpeechStatus {
  if (!availability.supported) return 'unsupported';
  switch (availability.onDevice) {
    case 'available': return 'ready';
    case 'downloadable': return 'installable';
    case 'downloading': return 'installing';
    default: return 'online';
  }
}

const INSTALL_FAILED = 'The speech pack did not install. Check your connection and try again, or type your answers instead.';

/** The browser answers this in milliseconds when it answers at all. */
export const SPEECH_CHECK_TIMEOUT_MS = 10000;

export function useSpeechPack(speech: Pick<SpeechInput, 'availability' | 'install'>): SpeechPack {
  const mounted = useMountedRef();
  const [status, setStatus] = useState<SpeechStatus>('checking');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  const check = useCallback(async (): Promise<SpeechStatus> => {
    let next: SpeechStatus;
    try {
      next = toStatus(await withDeadline(speech.availability(), SPEECH_CHECK_TIMEOUT_MS, 'The speech check'));
    } catch {
      // Failed or never answered. The row says "could not be checked" and offers typing; the raw
      // reason would not help the user.
      next = 'unknown';
    }
    if (mounted.current) {
      setStatus(next);
      if (next === 'ready') setError(null);
    }
    return next;
  }, [speech, mounted]);

  useEffect(() => { void check(); }, [check]);

  // A pack download we did not start from here (another tab) finishes on its own: keep looking.
  usePolling(status === 'installing' && !busy, check, 3000);

  const guarded = useCallback((work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    void work()
      .catch((err: unknown) => { if (mounted.current) setError(errorText(err)); })
      .finally(() => {
        running.current = false;
        if (mounted.current) setBusy(false);
      });
  }, [mounted]);

  const install = useCallback(() => guarded(async () => {
    let installed = false;
    let reason = '';
    try {
      installed = await speech.install();
    } catch (err) {
      reason = errorText(err, '');
    }
    const next = await check();
    // 'installing' after a successful call means the pack is still coming down: polling takes over.
    if (next === 'ready' || (installed && next === 'installing') || !mounted.current) return;
    setError(reason ? `${INSTALL_FAILED} (${reason})` : INSTALL_FAILED);
  }), [guarded, speech, check, mounted]);

  const recheck = useCallback(() => guarded(async () => { await check(); }), [guarded, check]);

  return { status, busy, error, install, recheck };
}
