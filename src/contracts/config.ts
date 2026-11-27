// Routing config contract. Each AI task runs in exactly one place, and each cloud task on exactly
// one model (wave 13: no fallback, no second engine, no second mode). Defaults are bundled; the
// Firebase Remote Config parameter `routing_policy` (JSON) may set the model name of a cloud task
// (from ALLOWED_MODELS) and the timings below. Anything invalid is ignored.

import type { TaskName } from './ai';

/** The two Firebase AI Logic modes the app uses: a task runs in exactly one of them. */
export type InferenceModeName = 'ONLY_ON_DEVICE' | 'ONLY_IN_CLOUD';

/** Tasks that run on cloud Gemini (ONLY_IN_CLOUD), each on its one model (RoutingPolicy.models). */
export const CLOUD_TASKS = [
  'interviewerAct', 'howToSay', 'coachTurns', 'reviewCode', 'finalReport', 'generateProblem', 'speak',
] as const satisfies readonly TaskName[];
export type CloudTaskName = (typeof CLOUD_TASKS)[number];

/**
 * Tasks that run on Gemini Nano (ONLY_ON_DEVICE) at background priority. hearTurn is in neither
 * list: it runs on the speech engine chosen in Setup (TaskIO['hearTurn'].in.engine).
 */
export const DEVICE_TASKS = ['refineTurn', 'polishEnglish'] as const satisfies readonly TaskName[];
export type DeviceTaskName = (typeof DEVICE_TASKS)[number];

export interface RoutingPolicy {
  /** The one model of each cloud task. Remote Config may name another allowed model, never a second one. */
  models: Record<CloudTaskName, string>;
  ttsVoice: string;
  /** Per Gemini Nano call. */
  onDeviceTimeoutMs: number;
  /** Per try of an interactive cloud task (interviewerAct, howToSay, reviewCode) and of a voice line. */
  cloudTimeoutMs: number;
  /** Per try of a long cloud answer (finalReport, generateProblem, coachTurns). */
  strongTimeoutMs: number;
  english: { enabled: boolean; minShowIntervalSec: number };
  interviewer: { stuckAfterSec: number; warnAtSecLeft: number[]; maxHintLevel: number };
  /** Hearing (`hearTurn`) on the speech engine chosen in Setup. */
  hearing: {
    /** A hearing call that has not answered after this long is a miss. */
    deadlineMs: number;
    /** Longest clip in one call; longer turns are heard in pieces. */
    maxClipMs: number;
    /** Audio kept before the first and after the last voiced moment of a clip. */
    padMs: number;
  };
  /**
   * The floor (src/session turn assembler). Silence is measured from the candidate's last voiced
   * moment (SpeechInput.lastVoiceAt()).
   */
  floor: {
    /** Close after this much silence when the text ends addressed to the interviewer (question cue, "is that okay", "line N", a done phrase with nothing after it). */
    addressedMs: number;
    /** ...after a complete sentence. */
    completeMs: number;
    /** ...after a dangling ending (article, preposition, conjunction, "we have a", "let me") or a filler. */
    danglingMs: number;
    /** Hard cap on one turn. */
    maxTurnMs: number;
    /** An unprompted interviewer line (Decision.unprompted) needs this much quiet with no open turn. */
    unpromptedQuietMs: number;
    /** An unprompted line still waiting for that quiet after this long is dropped ('spoken' outcome 'dropped'). */
    unpromptedGiveUpMs: number;
  };
}

export const DEFAULT_ROUTING: RoutingPolicy = {
  // gemini-3.8-flash with no thinking budget (sdk.ts) answered the interviewer in ~2.5 s and judged
  // code correctly on replays of a real interview, where flash-lite gave the solution away (2026-11-26).
  models: {
    interviewerAct: 'gemini-3.8-flash',
    howToSay: 'gemini-3.8-flash',
    coachTurns: 'gemini-3.8-flash',
    reviewCode: 'gemini-3.8-flash',
    finalReport: 'gemini-3.8-flash',
    generateProblem: 'gemini-3.8-flash',
    speak: 'gemini-3.8-flash-tts',
  },
  ttsVoice: 'Kore',
  onDeviceTimeoutMs: 8000,
  cloudTimeoutMs: 12000,
  strongTimeoutMs: 30000,
  english: { enabled: true, minShowIntervalSec: 15 },
  interviewer: { stuckAfterSec: 90, warnAtSecLeft: [900, 600], maxHintLevel: 5 },
  // Nano hears a 20-30 s clip in about 1-1.5 s (2.4 s on the first call after create).
  hearing: { deadlineMs: 2500, maxClipMs: 30_000, padMs: 300 },
  floor: { addressedMs: 1200, completeMs: 2500, danglingMs: 4500, maxTurnMs: 45_000, unpromptedQuietMs: 2500, unpromptedGiveUpMs: 20_000 },
};

/** The models Remote Config may name: a text model for a text task, a voice model for `speak`. */
export const ALLOWED_MODELS: { readonly text: readonly string[]; readonly voice: readonly string[] } = {
  text: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
  voice: ['gemini-3.8-flash-tts'],
};

export const REMOTE_CONFIG_KEY = 'routing_policy';

/**
 * Wave 12b (the owner's decision 2026-11-26: "use the GPU, serve a model"): a speech recognition
 * server on the user's own computer (tools/speech-server: faster-whisper, Whisper large-v3-turbo on
 * the GPU), bound to 127.0.0.1 only. Measured on the owner's RTX 3060 Ti: 20 s of accented English
 * in about 0.3 s with no word wrong where Gemini Nano got 0-4 % and Chrome's recogniser 35-97 % of
 * words wrong; a Mandarin sentence exactly. Its calls are recorded as source 'on_device'.
 * Never from Remote Config and never another host: a fixed loopback address.
 */
export const LOCAL_SPEECH_SERVER = 'http://127.0.0.1:8770';
