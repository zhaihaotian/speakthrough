// Test double for the Setup engine test. No test-framework imports.

import type { MicCheck, MicCheckResult, SpeechEngine } from '@/contracts';

/** A MicCheck the test drives: hold or fail start/stop, and see which engine it ran on and whether it was disposed. */
export interface FakeMicCheck extends MicCheck {
  starts: number;
  stops: number;
  /** The engine each start() was given, in order. */
  engines: SpeechEngine[];
  disposed: boolean;
  /** Replace to hold or fail opening the microphone. */
  onStart: () => Promise<void>;
  /** Replace to hold, fail or change what stop() reports. */
  onStop: () => Promise<MicCheckResult>;
}

export function fakeMicCheck(result: Partial<MicCheckResult> = {}): FakeMicCheck {
  const check: FakeMicCheck = {
    starts: 0,
    stops: 0,
    engines: [],
    disposed: false,
    onStart: async () => {},
    onStop: async () => ({ heard: 'Hello there.', lang: 'en', problem: null, ...result }),
    start(engine) {
      check.starts += 1;
      check.engines.push(engine);
      return check.onStart();
    },
    stop() { check.stops += 1; return check.onStop(); },
    dispose() { check.disposed = true; },
  };
  return check;
}
