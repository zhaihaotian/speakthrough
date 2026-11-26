import { useEffect, useState } from 'react';
import type { Readiness as AiReadiness } from '@/contracts';
import { withDeadline } from '@/ui/components/deadline';
import { useMountedRef } from '@/ui/components/hooks';

/**
 * Wave 12b: the local speech server (Whisper on this computer) as Setup knows it. 'none' also when
 * this client has no such probe (the fake client) or the page is not served from this computer.
 */
export interface SpeechServerState {
  status: 'checking' | 'up' | 'none';
  /** The model name /health gave ('large-v3-turbo'), when up. */
  model: string | null;
  /** True when /health said it runs on CUDA (the server can also be started on the CPU). */
  gpu: boolean;
}

/** readiness.speechServer() answers within 1.5 s by itself; this only guards a probe that hangs. */
export const SPEECH_SERVER_CHECK_TIMEOUT_MS = 5000;

const NONE: SpeechServerState = { status: 'none', model: null, gpu: false };

/** Asked once when Setup opens. */
export function useSpeechServer(readiness: Pick<AiReadiness, 'speechServer'>): SpeechServerState {
  const mounted = useMountedRef();
  const probe = readiness.speechServer;
  const [state, setState] = useState<SpeechServerState>(() => (probe ? { status: 'checking', model: null, gpu: false } : NONE));
  useEffect(() => {
    if (!readiness.speechServer) {
      setState(NONE);
      return;
    }
    let live = true;
    let asked: Promise<{ model: string } | null>;
    try {
      asked = readiness.speechServer();
    } catch {
      asked = Promise.resolve(null);
    }
    withDeadline(asked, SPEECH_SERVER_CHECK_TIMEOUT_MS, 'The speech server check')
      .catch(() => null)
      .then((answer) => {
        if (!live || !mounted.current) return;
        // The AI layer passes /health's device along (not in the contract's type yet: a request to the lead).
        const device = answer ? (answer as { device?: unknown }).device : undefined;
        setState(answer ? { status: 'up', model: answer.model, gpu: device === 'cuda' } : NONE);
      });
    return () => { live = false; };
  }, [readiness, mounted]);
  return state;
}
