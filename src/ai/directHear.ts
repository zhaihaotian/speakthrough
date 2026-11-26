// hearTurn on this computer (split out of direct.ts). Wave 12b (H1): while the local speech server
// (Whisper on this computer's GPU, speechServer.ts) is known to be up, the clip goes to it first;
// a server error, timeout or unusable answer falls to Gemini Nano exactly as before, inside the same
// deadline. Both engines are on-device (source 'on_device'): the audio stays on this computer.

import type { BrainNotes, TaskIO } from '@/contracts';
import type { DeviceQueue } from './deviceQueue';
import type { DeviceSessions } from './deviceSession';
import { ModelError, toModelError } from './port';
import type { Timers } from './port';
import type { SpeechServer } from './speechServer';
import {
  MEANING_INSTRUCTION, TRANSCRIBE_INSTRUCTION, cleanTranscript, detectLang, hearingProblem, hearingSystem, langFor, problemLine,
  whisperProblem, whisperPrompt,
} from './tasks/hearTurn';

/** Set once a model was really asked (the queue started the job, the request went out). */
export interface Reached {
  model: boolean;
}

type HearIn = TaskIO['hearTurn']['in'];
type HearOut = TaskIO['hearTurn']['out'];

/**
 * The local server's share of what is left of the hearing deadline (it answers 20 s of speech in
 * about 0.3 s); the rest stays for Gemini Nano when the server fails.
 */
export const SERVER_SHARE = 0.6;
export const SERVER_MAX_MS = 2_000;
const SERVER_MIN_MS = 300;

export function serverBudget(leftMs: number): number {
  return Math.max(Math.min(leftMs, SERVER_MIN_MS), Math.min(SERVER_MAX_MS, Math.round(leftMs * SERVER_SHARE)));
}

export interface HearerDeps {
  device: DeviceSessions;
  queue: DeviceQueue;
  timers: Timers;
  speechServer: SpeechServer | null;
  /** Gemini Nano takes this kind of input here (cached probe, direct.ts). */
  deviceReady(kind: 'audio', signal: AbortSignal): Promise<boolean>;
  /** The interview's notes once known: the problem line and title for the prompts. */
  notes(): BrainNotes | null;
}

export interface Hearer {
  /**
   * `signal` = the run's own (deadline + caller); `caller` = the caller's alone. `deadlineAt` on
   * the injected clock. Rejects with ModelError.
   */
  hear(input: HearIn, signal: AbortSignal, caller: AbortSignal | null, speculative: boolean, reached: Reached, deadlineAt: number): Promise<HearOut>;
}

export function createHearer(h: HearerDeps): Hearer {
  const { device, queue, timers } = h;

  function systemFor(input: HearIn): string {
    const notes = h.notes();
    return hearingSystem(notes ? problemLine(notes.title, notes.statement) : null, input.vocabulary);
  }

  /** The local server's transcript of the clip; rejects (ModelError) on a failure or an unusable answer. */
  async function transcribeOnServer(server: SpeechServer, input: HearIn, signal: AbortSignal, leftMs: number): Promise<string> {
    const got = await server.transcribe(input.audio, {
      // An English turn is never turned into Chinese; the hold is Mandarin by definition.
      lang: input.purpose === 'zhHold' ? 'zh' : 'en',
      prompt: whisperPrompt(h.notes()?.title ?? null, input.vocabulary),
      timeoutMs: serverBudget(leftMs),
      signal,
    });
    const text = cleanTranscript(got.text);
    const problem = hearingProblem(text, input.durationMs) ?? whisperProblem(text);
    if (problem) throw new ModelError('bad_output', `hearing (speech server): ${problem}`);
    return text;
  }

  /**
   * Gemini Nano's English meaning of a Mandarin clip the server wrote down, or null: Nano cannot
   * take audio here, its answer was unusable, or the deadline came first. Only the caller's own
   * abort rejects.
   */
  async function meaningOnDevice(input: HearIn, signal: AbortSignal, caller: AbortSignal | null, speculative: boolean): Promise<string | null> {
    try {
      if (!(await h.deviceReady('audio', signal))) return null;
      const system = systemFor(input);
      return await queue.run(async (slot) => {
        const meaning = cleanTranscript(await device.promptHearing(system, input.audio, MEANING_INSTRUCTION, slot));
        const problem = hearingProblem(meaning, input.durationMs);
        if (problem) throw new ModelError('bad_output', `hearing: ${problem}`);
        if (detectLang(meaning) !== 'en') throw new ModelError('bad_output', 'hearing: the meaning is not in English');
        return meaning;
      }, { priority: speculative ? 'speculative' : 'interactive', signal });
    } catch (err) {
      if (caller?.aborted) throw err;
      return null;
    }
  }

  async function onNano(input: HearIn, signal: AbortSignal, speculative: boolean, reached: Reached): Promise<HearOut> {
    const system = systemFor(input);
    const listen = async (instruction: string, slot: AbortSignal): Promise<string> => {
      const text = cleanTranscript(await device.promptHearing(system, input.audio, instruction, slot));
      const problem = hearingProblem(text, input.durationMs);
      if (problem) throw new ModelError('bad_output', `hearing: ${problem}`);
      return text;
    };
    return queue.run(async (slot): Promise<HearOut> => {
      reached.model = true;
      const transcript = await listen(TRANSCRIBE_INSTRUCTION, slot);
      const lang = langFor(input.purpose, transcript);
      if (lang === 'en') return { text: transcript, lang, original: null, engine: 'nano' };
      // Only now, and only for Mandarin, the meaning prompt (it paraphrases English speech).
      const meaning = await listen(MEANING_INSTRUCTION, slot);
      if (detectLang(meaning) !== 'en') throw new ModelError('bad_output', 'hearing: the meaning is not in English');
      return { text: meaning, lang, original: transcript, engine: 'nano' };
    }, { priority: speculative ? 'speculative' : 'interactive', signal });
  }

  return {
    async hear(input, signal, caller, speculative, reached, deadlineAt) {
      const server = h.speechServer;
      let serverMiss: ModelError | null = null;
      if (server?.isUp()) {
        reached.model = true;
        try {
          const transcript = await transcribeOnServer(server, input, signal, deadlineAt - timers.now());
          const lang = langFor(input.purpose, transcript);
          if (lang === 'en') return { text: transcript, lang, original: null, engine: 'whisper' };
          const meaning = await meaningOnDevice(input, signal, caller, speculative);
          return { text: meaning ?? transcript, lang, original: transcript, engine: 'whisper' };
        } catch (err) {
          const error = toModelError(err);
          if (error.kind === 'aborted') throw error;
          serverMiss = error;
        }
      }
      if (!(await h.deviceReady('audio', signal))) {
        // Where the server may come back this is not "no audio model here, stop asking" ('unavailable').
        if (serverMiss) throw serverMiss;
        if (server?.allowed) throw new ModelError('network', 'the local speech server is not answering and the on-device model cannot take audio here');
        throw new ModelError('unavailable', 'the on-device model cannot take audio here');
      }
      return onNano(input, signal, speculative, reached);
    },
  };
}
