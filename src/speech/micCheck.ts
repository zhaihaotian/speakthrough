// Setup's mic test: say one sentence and the speech engine chosen in Setup hears it. Its own short
// capture (not the interview's), released as soon as the clip is cut.

import { AiMissError } from '@/contracts';
import type { AiClient, MicCheck, MicCheckResult, SpeechEngine } from '@/contracts';
import { browserCaptureDeps, createAudioCapture } from './capture/capture';
import type { AudioCapture, CaptureDeps } from './capture/capture';
import { noop, realTimers } from './env';
import type { Timers } from './env';

export interface MicCheckEnv extends Timers {
  capture: CaptureDeps;
}

/** It records this long at most, then stops by itself. */
export const MIC_CHECK_MAX_MS = 10_000;
/** The test's hearing may take this long: the first Nano call of a page creates its session. */
export const MIC_CHECK_DEADLINE_MS = 15_000;

export const ENGINE_NAMES: Record<SpeechEngine, string> = { whisper: 'Whisper', nano: 'Gemini Nano' };

export const MIC_CHECK_PROBLEMS = {
  denied: 'The microphone is blocked for this site. Allow it in the address bar and try again.',
  noAudio: 'No audio was recorded.',
  notStarted: 'The test was not started.',
  nothingHeard: 'No words were heard. Say one sentence and try again.',
} as const;

/** Why the engine gave no text, in plain English. */
export function engineProblem(engine: SpeechEngine, err: unknown): string {
  const name = ENGINE_NAMES[engine];
  if (!(err instanceof AiMissError)) return `${name} could not hear the clip.`;
  if (err.reason === 'badOutput') return MIC_CHECK_PROBLEMS.nothingHeard;
  if (err.reason === 'timeout') return `${name} did not answer in time.`;
  if (err.reason === 'offline' || err.reason === 'unavailable') return `${name} is not ready.`;
  return `${name} could not hear the clip.`;
}

export function createMicCheckWith(
  deps: { ai: AiClient; vocabulary: string[] },
  overrides: Partial<MicCheckEnv> = {},
): MicCheck {
  const env: MicCheckEnv = { ...realTimers, capture: overrides.capture ?? browserCaptureDeps(), ...overrides };
  let capture: AudioCapture | null = null;
  let engine: SpeechEngine = 'nano';
  let startedAt = 0;
  let denied = false;
  let autoStop: unknown = null;
  let stopping: Promise<MicCheckResult> | null = null;
  let disposed = false;
  /** Cancels the hearing call when the test is disposed (Setup left). */
  let hearing: AbortController | null = null;

  async function start(chosen: SpeechEngine): Promise<void> {
    if (disposed || capture) return;
    const own = createAudioCapture(env.capture, env, { voice: noop, status: noop });
    // First thing in the click: the microphone (and the context's resume()).
    const opened = own.open();
    capture = own;
    engine = chosen;
    stopping = null;
    denied = false;
    startedAt = env.now();
    autoStop = env.setTimeout(() => { autoStop = null; void stop(); }, MIC_CHECK_MAX_MS);
    denied = (await opened).kind === 'denied';
  }

  async function hear(own: AudioCapture, endedAt: number): Promise<MicCheckResult> {
    if (denied) return { heard: null, lang: null, problem: MIC_CHECK_PROBLEMS.denied };
    const clip = await own.clip(startedAt, endedAt);
    const reason = own.reason;
    // The audio is cut: the microphone is released now, not at dispose().
    own.close();
    if (!clip) return { heard: null, lang: null, problem: reason ?? MIC_CHECK_PROBLEMS.noAudio };
    const controller = new AbortController();
    hearing = controller;
    try {
      const result = await deps.ai.run('hearTurn', {
        engine,
        audio: clip,
        durationMs: Math.max(0, endedAt - startedAt),
        vocabulary: deps.vocabulary.slice(0, 80),
        purpose: 'turn',
      }, { signal: controller.signal, deadlineMs: MIC_CHECK_DEADLINE_MS });
      const text = result.value.text.trim();
      if (!text) return { heard: null, lang: null, problem: MIC_CHECK_PROBLEMS.nothingHeard };
      return { heard: text, lang: result.value.lang, problem: null };
    } catch (err) {
      return { heard: null, lang: null, problem: engineProblem(engine, err) };
    } finally {
      if (hearing === controller) hearing = null;
    }
  }

  function stop(): Promise<MicCheckResult> {
    if (stopping) return stopping;
    const own = capture;
    if (!own) return Promise.resolve({ heard: null, lang: null, problem: MIC_CHECK_PROBLEMS.notStarted });
    if (autoStop !== null) { env.clearTimeout(autoStop); autoStop = null; }
    const endedAt = env.now();
    stopping = hear(own, endedAt).finally(() => {
      // A later start() is a new test.
      if (capture === own) capture = null;
    });
    return stopping;
  }

  function dispose(): void {
    disposed = true;
    hearing?.abort();
    hearing = null;
    if (autoStop !== null) { env.clearTimeout(autoStop); autoStop = null; }
    capture?.close();
  }

  return { start, stop, dispose };
}
