// Test double for the Setup mic check. No test-framework imports.

import type { MicCheck, MicCheckResult } from '@/contracts';

/** A MicCheck the test drives: hold or fail start/stop, push draft text, see whether it was disposed. */
export interface FakeMicCheck extends MicCheck {
  starts: number;
  stops: number;
  disposed: boolean;
  /** Replace to hold or fail opening the microphone. */
  onStart: () => Promise<void>;
  /** Replace to hold, fail or change what stop() reports. */
  onStop: () => Promise<MicCheckResult>;
  emitDraft(text: string): void;
}

export function fakeMicCheck(result: Partial<MicCheckResult> = {}): FakeMicCheck {
  const listeners = new Set<(text: string) => void>();
  const check: FakeMicCheck = {
    starts: 0,
    stops: 0,
    disposed: false,
    onStart: async () => {},
    onStop: async () => ({ draft: 'hello there', heard: 'Hello there.', lang: 'en', problem: null, ...result }),
    start() { check.starts += 1; return check.onStart(); },
    stop() { check.stops += 1; return check.onStop(); },
    onDraft(cb) {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    dispose() { check.disposed = true; listeners.clear(); },
    emitDraft(text) { for (const cb of [...listeners]) cb(text); },
  };
  return check;
}
