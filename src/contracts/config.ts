// Routing config contract. Defaults are bundled; Firebase Remote Config parameter `routing_policy`
// (JSON) may override them at run time. Every remote value is validated against these types and
// the allowlists below; anything invalid is ignored.
//
// Remote Config never decides where private data goes: see cloudAllowedForPrivate in AiDeps.

import type { TaskName } from './ai';

export type InferenceModeName = 'PREFER_ON_DEVICE' | 'ONLY_ON_DEVICE' | 'ONLY_IN_CLOUD' | 'PREFER_IN_CLOUD';

export interface RoutingPolicy {
  tasks: Record<TaskName, { mode: InferenceModeName }>;
  /** Interactive cloud calls walk this chain on 429 / 5xx / timeout. */
  cloudModelChain: string[];
  /** Work the user is not waiting on turn by turn: problem notes, final report. */
  strongModelChain: string[];
  ttsModel: string;
  ttsVoice: string;
  onDeviceTimeoutMs: number;
  cloudTimeoutMs: number;
  strongTimeoutMs: number;
  english: { enabled: boolean; minShowIntervalSec: number };
  interviewer: { stuckAfterSec: number; warnAtSecLeft: number[]; maxHintLevel: number };
  /**
   * v0.3: may Gemini Nano word the interviewer's replies (the device leg of `interviewerTurn`)?
   * Off by default: measured 2026-11-24, the free brain took 3.1 s on average and was right in about
   * 10 of 14 moments, and the narrow rewording job copied the prepared line (device-measurements.md,
   * 13:30). When false the cloud is the only engine that words a reply: a miss is asked again
   * (`brain.attempts`), and layer 1 words replies only when no engine can be asked at all.
   */
  deviceBrain: boolean;
  /** v0.3, layer 3: the brain (`interviewerTurn`). */
  brain: {
    /** Cloud engine deadline per attempt (hybrid). */
    cloudDeadlineMs: number;
    /**
     * Wave 10: when a cloud attempt has not answered after this long, the same request is sent a
     * second time and the first good answer wins (both end at the attempt's deadline).
     */
    hedgeAfterMs: number;
    /** Wave 10: cloud attempts for a turn that needs a reply before the turn is reported unanswered. */
    attempts: number;
    /** Device engine deadline per turn (only when `deviceBrain` is true: private, or hybrid after a switch). */
    deviceDeadlineMs: number;
    /** Hybrid: this many cloud misses in a row move LATER turns off the cloud: to layer 1, or to the device engine when `deviceBrain` is true (a 429 or offline switches at once). */
    missesBeforeSwitch: number;
    /** Hybrid: after a switch, try the cloud again after this long. */
    cloudRetryAfterMs: number;
    /** Transcript lines of context sent with each turn. */
    recentLines: number;
  };
  /** v0.3, layer 2: hearing a turn's audio on the device (`hearTurn`). */
  hearing: {
    /** Give up and keep the draft after this long. */
    deadlineMs: number;
    /** Start hearing speculatively after this much silence; dropped if speech resumes. */
    speculativeAfterMs: number;
    /** Longest clip in one call; longer turns are heard in pieces. */
    maxClipMs: number;
    /** Audio kept before the first and after the last voiced moment of a clip. */
    padMs: number;
  };
  /**
   * v0.3, the floor (src/session turn assembler). Silence is measured from the candidate's last
   * voiced moment (SpeechInput.lastVoiceAt()), never from a recogniser final.
   */
  floor: {
    /** Close after this much silence when the text ends addressed to the interviewer (question cue, "is that okay", "line N", a done phrase with nothing after it) or completes an answer to a pending question. */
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
  tasks: {
    classifyUtterance: { mode: 'PREFER_ON_DEVICE' },
    classifyApproach: { mode: 'PREFER_ON_DEVICE' },
    answerClarification: { mode: 'PREFER_ON_DEVICE' },
    interviewerReply: { mode: 'PREFER_ON_DEVICE' },
    pickHint: { mode: 'PREFER_ON_DEVICE' },
    polishEnglish: { mode: 'PREFER_ON_DEVICE' },
    // Wave 12: the cloud first (it resolves sound-alike Chinese from the context), Gemini Nano when it does not answer.
    howToSay: { mode: 'PREFER_IN_CLOUD' },
    pickFollowUp: { mode: 'PREFER_ON_DEVICE' },
    // DIRECT_TASKS: the mode is not read (engine order comes from RunOpts.engines); kept so the
    // record stays total and Remote Config cannot invent a route.
    interviewerTurn: { mode: 'ONLY_ON_DEVICE' },
    hearTurn: { mode: 'ONLY_ON_DEVICE' },
    reviewCode: { mode: 'ONLY_IN_CLOUD' },
    finalReport: { mode: 'ONLY_IN_CLOUD' },
    generateProblem: { mode: 'ONLY_IN_CLOUD' },
    speak: { mode: 'ONLY_IN_CLOUD' },
    // Wave 12: private by default (on the device); the cloud only with RunOpts.consented.
    coachTurns: { mode: 'PREFER_ON_DEVICE' },
    // Lead mode (the owner, 2026-11-26): the model interviewer is cloud only, no device leg. Nano
    // only cleans the recognised text of a turn, on the device, in parallel with that call.
    interviewerAct: { mode: 'ONLY_IN_CLOUD' },
    refineTurn: { mode: 'ONLY_ON_DEVICE' },
  },
  cloudModelChain: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'],
  // Measured 2026-11-23 on the free tier: gemini-4-hydrogen timed out at 45 s or answered 500
  // "high demand", gemini-3.8-flash hit its 20-requests-a-day limit, gemini-3.5-flash-lite wrote a
  // good report in about 8 s. Light model first; switch through Remote Config when quota allows.
  strongModelChain: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.8-flash'],
  ttsModel: 'gemini-3.8-flash-tts',
  ttsVoice: 'Kore',
  onDeviceTimeoutMs: 8000,
  cloudTimeoutMs: 12000,
  strongTimeoutMs: 30000,
  english: { enabled: true, minShowIntervalSec: 15 },
  interviewer: { stuckAfterSec: 90, warnAtSecLeft: [900, 600], maxHintLevel: 5 },
  deviceBrain: false,
  // Measured 2026-11-24 (device-measurements.md): flash-lite answers in 0.9-2.3 s in a good minute, so
  // 2.8 s covers it and a miss costs the candidate less waiting; the lean Nano leg takes 1.2-2.6 s.
  brain: { cloudDeadlineMs: 2800, hedgeAfterMs: 1500, attempts: 2, deviceDeadlineMs: 4000, missesBeforeSwitch: 2, cloudRetryAfterMs: 60_000, recentLines: 10 },
  // Nano hears a 20-30 s clip in about 1-1.5 s (2.4 s on the first call after create).
  hearing: { deadlineMs: 2500, speculativeAfterMs: 600, maxClipMs: 30_000, padMs: 300 },
  floor: { addressedMs: 1200, completeMs: 2500, danglingMs: 4500, maxTurnMs: 45_000, unpromptedQuietMs: 2500, unpromptedGiveUpMs: 20_000 },
};

/** Remote Config may only name models from this list. */
export const ALLOWED_MODELS: readonly string[] = [
  'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.8-flash-tts',
];

/** Tasks that must stay cloud-only whatever Remote Config says (too hard or too long for the on-device model). */
export const CLOUD_ONLY_TASKS: readonly TaskName[] = ['reviewCode', 'finalReport', 'generateProblem', 'speak', 'interviewerAct'];

/**
 * Tasks whose input contains the candidate's own words or code. They reach the cloud only when
 * the user has agreed to cloud mode (no on-device model on this machine). Hard-coded on purpose.
 */
export const PRIVATE_TASKS: readonly TaskName[] = [
  'classifyUtterance', 'classifyApproach', 'answerClarification', 'interviewerReply',
  'pickHint', 'polishEnglish', 'pickFollowUp', 'coachTurns', 'refineTurn',
];

/**
 * Wave 12: tasks whose input is the TEXT of what the candidate just said, and that may use the
 * cloud on any machine exactly as the brain does (Setup says so before Start): the Chinese help.
 * Routed by `tasks[...].mode` through Firebase AI Logic hybrid inference (PREFER_IN_CLOUD: the
 * cloud first, Gemini Nano when it does not answer in time). Never audio.
 */
export const SPOKEN_TEXT_TASKS: readonly TaskName[] = ['howToSay'];

/**
 * v0.3: tasks that may always use the cloud engine, on any machine: the interviewer's brain. The
 * text of the turn, the code and test facts only; Setup says so before Start. (Until wave 11 this
 * needed the user's choice of hybrid over Private mode; that mode is gone.)
 */
export const HYBRID_TASKS: readonly TaskName[] = ['interviewerTurn'];

/** v0.3: tasks whose input is the candidate's voice. Never the cloud, in any mode (CLAUDE.md rule 8). */
export const AUDIO_TASKS: readonly TaskName[] = ['hearTurn'];

export const REMOTE_CONFIG_KEY = 'routing_policy';

/**
 * Wave 12b (the owner's decision 2026-11-26: "use the GPU, serve a model"): a speech recognition
 * server on THIS computer (tools/speech-server: faster-whisper, Whisper large-v3-turbo on the GPU),
 * bound to 127.0.0.1 only. Measured on the owner's RTX 3060 Ti: 20 s of accented English in about
 * 0.3 s with no word wrong where Gemini Nano got 0-4 % and Chrome's recogniser 35-97 % of words
 * wrong; a Mandarin sentence exactly. The audio goes to it over the loopback interface and never
 * leaves the computer, so it is an on-device engine (source 'on_device').
 * Never from Remote Config and never another host: a fixed loopback address.
 */
export const LOCAL_SPEECH_SERVER = 'http://127.0.0.1:8770';

/**
 * Whether the app may contact LOCAL_SPEECH_SERVER from this page: only when the page itself is
 * served from this computer (127.0.0.1 / localhost). On a public page Chrome would ask the visitor
 * for local-network access, and a visitor has no such server.
 */
export function speechServerAllowed(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}
