// hearTurn on the engine the call names, and only on it (split out of direct.ts): Whisper on the
// local speech server (speechServer.ts) or Gemini Nano's audio input (direct Prompt API). Whisper
// hears a turn with lang 'en' and the Chinese hold with lang 'auto'; Nano gets the plain transcribe
// prompt for both. A Mandarin transcript comes back as written (lang 'zh' / 'mixed'): the session
// gives it to howToSay as Chinese.

import type { HearingNotes, SpeechEngine, TaskIO } from '@/contracts';
import type { DeviceQueue } from './deviceQueue';
import type { DeviceSessions } from './deviceSession';
import { ModelError } from './port';
import type { Timers } from './port';
import type { SpeechServer } from './speechServer';
import { withTrailingSilence } from '@/speech/capture/wav';
import {
  NANO_TAIL_SILENCE_MS, TRANSCRIBE_INSTRUCTION, cleanTranscript, hearingProblem, hearingSystem, langFor, whisperPrompt,
} from './tasks/hearTurn';

/** Set once a model was really asked (the queue started the job, the request went out). */
export interface Reached {
  model: boolean;
}

type HearIn = TaskIO['hearTurn']['in'];
type HearOut = TaskIO['hearTurn']['out'];

export interface HearerDeps {
  device: DeviceSessions;
  queue: DeviceQueue;
  timers: Timers;
  /** The Whisper engine; null when this client has none. */
  speechServer: SpeechServer | null;
  /** Gemini Nano takes audio here (cached probe, direct.ts). */
  deviceReady(kind: 'audio', signal: AbortSignal): Promise<boolean>;
  /** The interview's notes once known: the title for Whisper's prompt. */
  notes(): HearingNotes | null;
}

export interface Hearer {
  /**
   * `signal` = the run's own (deadline + caller); `deadlineAt` on the injected clock. Rejects with
   * ModelError. `_caller` (the caller's own signal) is not needed here; direct.ts still passes it.
   */
  hear(input: HearIn, signal: AbortSignal, _caller: AbortSignal | null, speculative: boolean, reached: Reached, deadlineAt: number): Promise<HearOut>;
}

/** '' is a real answer: the engine heard no words in the clip. */
function heard(text: string, purpose: HearIn['purpose'], engine: SpeechEngine): HearOut {
  const lang = text === '' ? 'en' : langFor(purpose, text);
  return { text, lang, original: lang === 'en' ? null : text, engine };
}

export function createHearer(h: HearerDeps): Hearer {
  const { device, queue, timers } = h;

  async function onWhisper(input: HearIn, signal: AbortSignal, reached: Reached, deadlineAt: number): Promise<HearOut> {
    const server = h.speechServer;
    if (!server) throw new ModelError('unavailable', 'this client has no speech server');
    reached.model = true;
    const got = await server.transcribe(input.audio, {
      lang: input.purpose === 'zhHold' ? 'auto' : 'en',
      prompt: whisperPrompt(h.notes()?.title ?? null, input.vocabulary),
      timeoutMs: deadlineAt - timers.now(),
      signal,
    });
    const text = cleanTranscript(got.text);
    const problem = hearingProblem(text, input.durationMs);
    if (problem) throw new ModelError('bad_output', `hearing (Whisper): ${problem}`);
    return heard(text, input.purpose, 'whisper');
  }

  async function onNano(input: HearIn, signal: AbortSignal, speculative: boolean, reached: Reached): Promise<HearOut> {
    if (!(await h.deviceReady('audio', signal))) throw new ModelError('unavailable', 'Gemini Nano cannot take audio here');
    const system = hearingSystem(input.vocabulary);
    const audio = await withTrailingSilence(input.audio, NANO_TAIL_SILENCE_MS);
    return queue.run(async (slot): Promise<HearOut> => {
      reached.model = true;
      const text = cleanTranscript(await device.promptHearing(system, audio, TRANSCRIBE_INSTRUCTION, slot));
      const problem = hearingProblem(text, input.durationMs);
      if (problem) throw new ModelError('bad_output', `hearing (Gemini Nano): ${problem}`);
      return heard(text, input.purpose, 'nano');
    }, { priority: speculative ? 'speculative' : 'interactive', signal });
  }

  return {
    hear(input, signal, _caller, speculative, reached, deadlineAt) {
      return input.engine === 'whisper' ? onWhisper(input, signal, reached, deadlineAt) : onNano(input, signal, speculative, reached);
    },
  };
}
