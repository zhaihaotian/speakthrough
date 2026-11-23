// A scripted stand-in for the AI client's cloud voice, timed on the FakeClock.

import { AiUnavailableError } from '@/contracts';
import type { AiClient, SpeechChunk } from '@/contracts';
import type { FakeClock } from './fakeClock';

export type VoiceStep =
  | { afterMs: number; chunk: SpeechChunk }
  | { afterMs: number; error: Error }
  /** Never yields again and never ends. */
  | { hang: true };

export interface FakeVoiceAi {
  ai: AiClient;
  /** Texts requested from the cloud voice, in order. */
  calls: string[];
  signals: (AbortSignal | undefined)[];
  /** Script for a text; texts without one use `fallback`. */
  scripts: Map<string, VoiceStep[]>;
  fallback: VoiceStep[];
  /** When set, speakStream itself throws (before any iteration). */
  throwOnCall: Error | null;
}

export const voiceDown = (): Error => new AiUnavailableError('speak', 'The voice model is not available.');

export function createFakeVoiceAi(clock: FakeClock, fallback: VoiceStep[] = []): FakeVoiceAi {
  const sleep = (ms: number): Promise<void> => new Promise((resolve) => { clock.setTimeout(resolve, ms); });

  async function* stream(steps: VoiceStep[]): AsyncGenerator<SpeechChunk> {
    for (const step of steps) {
      if ('hang' in step) {
        await new Promise<void>(() => {});
        return;
      }
      await sleep(step.afterMs);
      if ('error' in step) throw step.error;
      yield step.chunk;
    }
  }

  const fake: FakeVoiceAi = {
    calls: [],
    signals: [],
    scripts: new Map(),
    fallback,
    throwOnCall: null,
    ai: {
      run: () => Promise.reject(new Error('run() is not used by the speaker')),
      warmUp: () => Promise.resolve(),
      speakStream(text, opts) {
        fake.calls.push(text);
        fake.signals.push(opts?.signal);
        if (fake.throwOnCall) throw fake.throwOnCall;
        return stream(fake.scripts.get(text) ?? fake.fallback);
      },
    },
  };
  return fake;
}
