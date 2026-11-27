// One hearing call on the interview's speech engine (hearTurn): a stretch of the candidate's audio,
// cut from the microphone and heard by the engine chosen in Setup, and only by it. A caption runs at
// the device queue's speculative priority and is not retried (the next caption is); a final hearing
// is interactive and is asked once more after a failure, then the failure is the caller's to show.

import { AiAbortedError, AiMissError } from '@/contracts';
import type { AiSource, SpeechEngine, TurnLang } from '@/contracts';
import type { SessionCore } from './core';

export interface Heard {
  /** What the engine wrote; '' when it heard no words. */
  text: string;
  lang: TurnLang;
  source: AiSource;
  engine: SpeechEngine;
}

export type HearOutcome =
  | { kind: 'heard'; heard: Heard }
  | { kind: 'failed'; error: string }
  | { kind: 'aborted' };

export interface HearRequest {
  /** Injected-clock times of the audio, padding included. */
  fromMs: number;
  toMs: number;
  purpose: 'turn' | 'zhHold';
  /** A live caption (speculative, no retry) or a final text (interactive, one retry). */
  caption: boolean;
  vocabulary: string[];
  signal: AbortSignal;
}

export interface Hearing {
  readonly engine: SpeechEngine;
  hear(request: HearRequest): Promise<HearOutcome>;
}

const ENGINE_NAMES: Record<SpeechEngine, string> = { whisper: 'Whisper', nano: 'Gemini Nano' };
export const NO_RECORDING = 'The microphone recording is not available, so nothing could be heard.';

/** What the transcript says when the engine did not hear a turn (after the retry). */
export function hearingFailed(engine: SpeechEngine): string {
  return `${ENGINE_NAMES[engine]} could not hear that. Please say it again.`;
}

export function createHearing(core: SessionCore): Hearing {
  const { deps } = core;
  const engine = deps.speechEngine;

  async function once(request: HearRequest, audio: Blob): Promise<HearOutcome | 'retry'> {
    const { deadlineMs } = deps.routing().hearing;
    const durationMs = Math.round(request.toMs - request.fromMs);
    const result = await core.call('hearTurn', { engine, audio, durationMs, vocabulary: request.vocabulary, purpose: request.purpose }, {
      signal: request.signal,
      capMs: deadlineMs + 250,
      run: { deadlineMs, ...(request.caption ? { speculative: true } : {}) },
    });
    if (request.signal.aborted || !core.alive()) return { kind: 'aborted' };
    if (result.ok) {
      const value = result.value.value;
      const text = typeof value?.text === 'string' ? value.text.trim() : '';
      const lang = value?.lang === 'zh' || value?.lang === 'mixed' ? value.lang : 'en';
      return { kind: 'heard', heard: { text, lang: text === '' ? 'en' : lang, source: result.value.source, engine } };
    }
    if (result.reason === 'error' && result.error instanceof AiAbortedError) return { kind: 'aborted' };
    // Nothing usable in the audio (silence, a noise): the engine heard no words.
    if (result.reason === 'error' && result.error instanceof AiMissError && result.error.reason === 'badOutput') {
      return { kind: 'heard', heard: { text: '', lang: 'en', source: 'on_device', engine } };
    }
    if (result.reason === 'error' && !request.caption) console.warn(`[session] ${ENGINE_NAMES[engine]} did not hear a clip`, result.error);
    return 'retry';
  }

  async function hear(request: HearRequest): Promise<HearOutcome> {
    let audio: Blob | null;
    try {
      audio = await deps.speech.clip(request.fromMs, request.toMs);
    } catch (err) {
      console.warn('[session] the microphone gave no clip', err);
      audio = null;
    }
    if (request.signal.aborted || !core.alive()) return { kind: 'aborted' };
    if (!audio) return { kind: 'failed', error: NO_RECORDING };
    if (!request.caption) core.privacy('device', 'Hearing', 'your voice (one turn)');
    const first = await once(request, audio);
    if (first !== 'retry') return first;
    if (request.caption) return { kind: 'failed', error: hearingFailed(engine) };
    const second = await once(request, audio);
    return second === 'retry' ? { kind: 'failed', error: hearingFailed(engine) } : second;
  }

  return { engine, hear };
}
