// AI layer contract. One entry per AI task; the client routes each call to the on-device model
// (Gemini Nano through Firebase AI Logic hybrid inference) or to cloud Gemini.

import type {
  ApproachMatch, ApproachQuality, BrainEngine, BrainVerdict, CodeReview, InterviewerMove, InterviewerStyle, PendingAsk,
  UtteranceCategory, CheckItem, CheckState, TurnBrief, TurnLang,
} from './interview';
import type { Difficulty, Problem } from './problem';
import type { ReportAi, SolutionVersion, TurnCoaching } from './report';
import type { AiSource } from './telemetry';

export type TaskName =
  | 'classifyUtterance' | 'classifyApproach' | 'answerClarification' | 'interviewerReply'
  | 'pickHint' | 'polishEnglish' | 'howToSay' | 'pickFollowUp'           // on-device by default
  | 'interviewerTurn' | 'hearTurn'                                         // v0.3: direct device session (+ cloud brain in hybrid)
  | 'reviewCode' | 'finalReport' | 'generateProblem' | 'speak'           // cloud only
  | 'coachTurns'                                                          // wave 12: the report's per-turn English coaching
  | 'interviewerAct' | 'refineTurn';                                     // lead mode: the model interviewer + Nano's text clean-up

/** Lead mode: what the interviewer model may ask the session to do with its reply. */
export type LeadAction = 'none' | 'run_hidden_tests' | 'give_hint' | 'ask_follow_up' | 'wrap_up' | 'end';
export const LEAD_ACTIONS: readonly LeadAction[] = ['none', 'run_hidden_tests', 'give_hint', 'ask_follow_up', 'wrap_up', 'end'];
/** Lead mode: the checklist items the model may mark as shown by the candidate. */
export const LEAD_COVERABLE: readonly CheckItem[] = ['clarify', 'approach', 'complexity', 'edgeCases', 'verify'];

/** Lead mode: the interviewer's notes for one interview (static; the prompt's cached prefix). */
export interface LeadNotes {
  title: string;
  statement: string;
  examples: string[];
  entry: string;
  constraints: string[];
  approaches: { id: string; name: string; tier: string; time: string; space: string; summary: string }[];
  /** The hint ladder, in order (level 1 first). */
  hints: string[];
  /** Follow-ups; id 'f1', 'f2', … is index + 1. */
  followUps: { id: string; kind: string; ask: string; goodAnswer: string }[];
  edgeCases: string[];
}

/** Lead mode: the interviewer model's decision for one moment (schema-enforced). */
export interface InterviewerAct {
  /** '' = stay silent. */
  reply: string;
  addressed: boolean;
  action: LeadAction;
  hintLevel: number | null;
  followUpId: string | null;
  covered: CheckItem[];
  approachId: string | null;
  approachQuality: ApproachQuality;
  time: string | null;
  space: string | null;
}

/**
 * Text tasks that run on the device by default through Firebase AI Logic hybrid inference. In v0.3
 * the live path calls classifyUtterance, classifyApproach, answerClarification and interviewerReply
 * with `ruleOnly` only (their model calls are kept for evals and as a fallback); polishEnglish,
 * pickHint, pickFollowUp and howToSay keep their model calls. The two v0.3 tasks are NOT in this list:
 * see DIRECT_TASKS. Since wave 12 howToSay is routed cloud-first (SPOKEN_TEXT_TASKS): it stays here
 * for the callers that count device calls, and they leave it out where a cloud answer would mean
 * "cloud mode". coachTurns is not listed: its cloud call is a consented one (RunOpts.consented).
 */
export const ON_DEVICE_TASKS: readonly TaskName[] = [
  'classifyUtterance', 'classifyApproach', 'answerClarification', 'interviewerReply',
  'pickHint', 'polishEnglish', 'howToSay', 'pickFollowUp',
];

/**
 * v0.3 tasks whose device leg is a DIRECT Prompt API session owned by src/ai/sdk.ts (never the
 * Firebase hybrid path, which cannot carry audio and would silently send an audio request to the
 * cloud under PREFER_ON_DEVICE). They have no rule: when no engine answers, run() rejects with
 * AiMissError and the caller uses layer 1 (interviewerTurn) or keeps the draft (hearTurn).
 * Engine order comes from RunOpts.engines, never from Remote Config. Privacy: HYBRID_TASKS and
 * AUDIO_TASKS in config.ts.
 */
export const DIRECT_TASKS: readonly TaskName[] = ['interviewerTurn', 'hearTurn'];

/** One line of recent conversation given to a model as context. */
export interface Turn {
  who: 'you' | 'interviewer';
  text: string;
}

export interface TaskIO {
  /** Every finished utterance. Decides whether the interviewer should respond at all. */
  classifyUtterance: {
    in: {
      utterance: string;
      /** Last few turns, oldest first. */
      recent: Turn[];
      /** What the interviewer is waiting on, if anything. An utterance that answers it is 'answer'. */
      pending: PendingAsk | null;
      /** Has the candidate started writing code? */
      coding: boolean;
      /** Edge cases from the hidden notes, so the model can report which were raised (keywords feed the rule fallback). */
      edgeCases: { id: string; label: string; keywords: string[] }[];
    };
    out: {
      category: UtteranceCategory;
      also: UtteranceCategory[];
      /** Canonical big-O ('O(n log n)') if the candidate stated it, else null. */
      time: string | null;
      space: string | null;
      edgeIds: string[];
    };
  };

  /** When the candidate describes an approach: which of the problem's known approaches is it? */
  classifyApproach: {
    in: {
      utterance: string;
      recent: Turn[];
      /** Keywords feed the rule fallback only; do not put them in the prompt. */
      approaches: { id: string; name: string; summary: string; tier: 'brute' | 'better' | 'optimal'; keywords: string[] }[];
    };
    out: ApproachMatch;
  };

  /** Answer a clarifying question from the hidden notes. Reveal only the asked-about fact; never the approach. */
  answerClarification: {
    in: {
      question: string;
      recent: Turn[];
      statement: string;
      examples: string[];
      /** Constraint facts from the hidden notes, with the bank's keywords (for the rule fallback only). */
      facts: { fact: string; keywords: string[] }[];
      /**
       * Technique and approach names from the hidden notes. The answer must never confirm, deny or
       * mention any of them: "Should I use a sliding window?" gets "What do you think?", not "Yes".
       */
      avoid: string[];
      /** Seconds left, for "how much time do I have" style questions; null when untimed. */
      secLeft: number | null;
    };
    out: {
      /** One or two short spoken sentences. */
      answer: string;
    };
  };

  /** Reword a canonical interviewer line so it fits what was just said. Must keep its meaning and add no hint. */
  interviewerReply: {
    in: {
      move: InterviewerMove;
      canonical: string;
      recent: Turn[];
      strictness: InterviewerStyle['strictness'];
    };
    out: { text: string };
  };

  /** Fit the chosen hint rung to where the candidate says they are stuck. Must not go beyond the rung. */
  pickHint: {
    in: {
      /** 1–5. */
      level: number;
      rung: string;
      recent: Turn[];
      /** The candidate's current code, trimmed. */
      code: string;
    };
    out: { text: string };
  };

  /** A slightly better way to say what the candidate just said. null when it was fine already. */
  polishEnglish: {
    in: { utterance: string };
    out: {
      /** The phrase worth changing, copied from the utterance; null when nothing to improve. */
      said: string | null;
      better: string | null;
      why: string | null;
    };
  };

  /** Turn a machine translation (already English) into natural spoken interview English. */
  howToSay: {
    in: {
      /** The English the Translator gave; '' when only `zh` is known (wave 12b: the hold heard by the local server). */
      english: string;
      recent: Turn[];
      /**
       * Wave 12 (the owner said "枚举" three times and got "preprocess"): the Chinese as the
       * recogniser wrote it. It may hold sound-alike errors ("梅居" for "枚举"); the model guesses the
       * intended words from the sound and the context. Absent on the old path (English only).
       */
      zh?: string;
      /** Wave 12: the problem's title and its technical vocabulary, to resolve sound-alike words. */
      problemTitle?: string;
      vocabulary?: string[];
    };
    out: {
      say: string;
      alts: string[];
      /** Wave 12: the Chinese as the model understood it (shown instead of the raw recogniser text); absent when `zh` was not given. */
      meant?: string;
    };
  };

  /**
   * Wave 12 (the owner: "针对我说的每一句话，猜我当时想说什么，然后一个更合适的表达"): English coaching
   * for every substantive candidate turn of the interview, for the report. One call for the whole
   * interview. The model skips turns with nothing to improve ("Okay.", "Go ahead"): they are simply
   * absent from `items`. Never about accent or speed; never about the technical content.
   * Routed like a private task: on the device (Gemini Nano, a few turns per call) unless the user
   * approved the report upload, then the caller passes RunOpts.consented and the cloud writes it
   * (the same transcript is in the approved finalReport payload).
   */
  coachTurns: {
    in: {
      problemTitle: string;
      /** Candidate turns in order. `before` = the interviewer line the turn replies to, or null. */
      turns: { id: string; text: string; before: string | null }[];
    };
    out: { items: TurnCoaching[] };
  };

  /** Choose a follow-up from the candidates. */
  pickFollowUp: {
    in: {
      followUps: { index: number; kind: string; ask: string }[];
      secLeft: number | null;
      /** One line about how the session went so far. */
      summary: string;
    };
    out: { index: number };
  };

  /** Cloud. Only called after every hidden test passes. Sends code + problem, nothing spoken. */
  reviewCode: {
    in: {
      statement: string;
      entry: string;
      code: string;
      approaches: { id: string; name: string; time: string; space: string; tier: string }[];
    };
    out: CodeReview;
  };

  /** Cloud. Sent only after the user confirms the exact payload. */
  finalReport: {
    in: ReportInput;
    out: ReportAi;
  };

  /** Cloud. Writes the hidden notes, reference solution and tests for a pasted or new problem. */
  generateProblem: {
    in: { pasted?: string; topic?: string; difficulty?: Difficulty };
    out: Problem;
  };

  /** Cloud TTS for one sentence or short paragraph. */
  speak: {
    in: { text: string; rate?: number };
    out: { audio: ArrayBuffer; mimeType: string };
  };

  /**
   * Lead mode: the model interviewer. One cloud call per closed candidate turn (`turn`), or per
   * session moment (`note`: the hidden tests finished, a long silence). No rule, no device leg.
   */
  interviewerAct: {
    in: {
      notes: LeadNotes;
      /** Facts computed by code: time left, last Run, hidden tests, hints, follow-ups, wrap-up. */
      facts: string[];
      /** The editor text now, raw (the task numbers the lines). */
      code: string;
      /** The last lines verbatim, oldest first, and how many earlier lines were left out. */
      transcript: Turn[];
      earlier: number;
      /** The candidate's new turn as heard (may hold mishearings); null for a session moment. */
      turn: string | null;
      /** A session moment or a retry note; null when none. */
      note: string | null;
    };
    out: InterviewerAct;
  };

  /** Lead mode, on the device: the turn as heard with obvious recognition errors fixed, nothing else changed. */
  refineTurn: {
    in: { text: string; vocabulary: string[] };
    out: { text: string };
  };

  /**
   * v0.3, layer 3: one call per closed candidate turn (never speculative). Hear, decide, reply.
   * Engines (RunOpts.engines): hybrid ['cloud'] (deadline routing.brain.cloudDeadlineMs = 3500), or
   * after a switch ['device']; private ['device'] (routing.brain.deviceDeadlineMs = 4000). The same
   * system prompt and schema on both engines; the device leg adds few-shot examples and keeps one
   * base session per interview (prepareInterview) cloned per call. parse() runs the CONTENT guards.
   * No rule: on a miss run() rejects with AiMissError and the policy answers from layer 1.
   */
  interviewerTurn: {
    in: {
      /** Static for the interview (the device base session holds it). Never the reference solution. */
      notes: BrainNotes;
      /** The supervisor's brief for this turn (Policy.brief). */
      brief: TurnBrief;
      /** The editor text NOW, raw. The AI layer numbers the lines ("  7| for value in coins :") and clips around brief facts' lines. */
      code: string;
      /** The last 10 transcript lines before this turn, oldest first; interviewer lines exactly as spoken. */
      recent: Turn[];
      turn: {
        /** The draft recogniser's words (errors included). */
        draft: string;
        /** The heard text the policy reads (hearTurn output, else the draft). */
        heard: string;
        typed: boolean;
        lang: TurnLang;
      };
      /**
       * Wave 10b: this is another attempt for the same turn. `say` is what the model wrote last time
       * (null when it wrote nothing or chose silence) and `why` is the supervisor's reason for not
       * using it, in plain words ("gives a hint that is not allowed", "writes code", "said nothing
       * although a reply is owed"). The prompt shows both so the next reply avoids the same thing.
       */
      retry?: { say: string | null; why: string };
      /**
       * Wave 12: true on the last attempt for this turn (the session will not ask again). The
       * content guards then keep the words unless a HARD rule is broken (writes code or the fix,
       * reads the hidden notes out or names a technique the candidate has not named, speaks as the
       * candidate, agrees against the facts). A soft finding (length, more than one question, the
       * word "wrong", …) is written to `guardNote` and the words stay in `say`.
       */
      final?: boolean;
    };
    out: BrainVerdict;
  };

  /**
   * v0.3, layer 2: Gemini Nano hears the turn's audio (Prompt API audio input, device only, never the
   * cloud, never the Firebase SDK). Speculative: started at about 600 ms of silence and aborted
   * (signal) if speech resumes. Deadline routing.hearing.deadlineMs (2500). Do NOT pass the draft
   * as a hint (measured: Nano then copies its errors). No rule: a miss or an empty `text` rejects
   * with AiMissError and the draft stands.
   * Measured (device-measurements.md, addendum 11:15): the model output is PLAIN TEXT (no JSON, no
   * responseConstraint) from a literal "transcribe word for word" prompt that never mentions
   * Mandarin. Mandarin is detected in code (Han characters in the transcript); only then a second
   * call on the same clip asks for the English meaning. That second prompt is never used on English.
   */
  hearTurn: {
    in: {
      /** audio/wav, 16 kHz mono 16-bit PCM, at most 30 s (SpeechInput.clip). Longer turns are heard in pieces by the caller. */
      audio: Blob;
      durationMs: number;
      /** Words to listen for: problem nouns, entry and parameter names, identifiers in the code, spoken forms ("dp of i", "minus one", "line eleven"). At most 80. */
      vocabulary: string[];
      /**
       * 'turn': transcribe; when the transcript has Han characters, a second call gives the English
       * meaning (lang 'zh' / 'mixed'). 'zhHold': the held speech is Mandarin by definition: transcribe,
       * then always the English-meaning call.
       */
      purpose: 'turn' | 'zhHold';
    };
    out: {
      /** The transcript in English (for Mandarin, the English meaning). Never empty (an empty answer is a miss). */
      text: string;
      /**
       * 'en': no Han characters; 'zh': mostly Han; 'mixed': Han and English words. Decided in code, never
       * by the model. purpose 'zhHold' is Mandarin by definition: a transcript without Han is 'mixed'.
       */
      lang: TurnLang;
      /**
       * The transcript as spoken (Han characters, English terms kept) when lang is 'zh' or 'mixed', for
       * the line's hover and the coach's how-to-say card; null for 'en'. If the English-meaning call
       * misses, the whole hearTurn is a miss: for 'turn' the draft stands; for 'zhHold' the session
       * falls back to the hold's own `zh` and the Translator (docs/briefs/iter2/session.md).
       */
      original: string | null;
      /**
       * Wave 12b: which on-device engine heard the clip: 'whisper' = the local speech server on this
       * computer (LOCAL_SPEECH_SERVER, Whisper on the GPU), 'nano' = Gemini Nano in Chrome. Both are
       * source 'on_device': the audio never leaves the computer. Absent = 'nano' (older fakes).
       */
      engine?: 'whisper' | 'nano';
    };
  };
}

/**
 * v0.3: everything static the brain knows about the interview. Built by the session from the
 * problem at Start. Never contains the reference or slow solution.
 */
export interface BrainNotes {
  problemId: string;
  title: string;
  statement: string;
  /** "coins = [1, 5, 10], amount = 27 -> 5". */
  examples: string[];
  /** Python signature without the colon. */
  entry: string;
  /** Constraint facts the interviewer may reveal when asked. */
  facts: string[];
  edgeCases: { id: string; label: string }[];
  approaches: { id: string; name: string; summary: string; tier: 'brute' | 'better' | 'optimal'; time: string; space: string }[];
  style: InterviewerStyle;
}

/** Exactly what is uploaded for the final report; the UI shows this object before sending. */
export interface ReportInput {
  problem: { title: string; statement: string };
  durationSec: number;
  style: InterviewerStyle;
  transcript: { t: number; who: 'you' | 'interviewer'; text: string }[];
  checklist: { item: CheckItem; state: CheckState | null }[];
  hintsUsed: number;
  solutions: Pick<SolutionVersion, 'version' | 'atSec' | 'code' | 'passed' | 'total' | 'tooSlow' | 'firstFail'>[];
  /** Live English tips already shown or queued. */
  tips: { said: string; better: string }[];
  selfAssessment: string | null;
}

export interface AiResult<O> {
  value: O;
  source: AiSource;
  latencyMs: number;
  task: TaskName;
  /** Cloud model that answered, when source is 'cloud'. */
  model?: string;
}

/** One cloud attempt of a long task, for progress text ("The cloud model is busy. Trying again (2 of 6)…"). */
export interface AttemptInfo {
  task: TaskName;
  /** 1 for the first try. */
  attempt: number;
  /** Upper bound on tries, when known. */
  of?: number;
  model: string;
  /** Why the previous try did not answer, e.g. "500 high demand"; '' before the first try. */
  reason: string;
}

export interface RunOpts {
  /** Aborting rejects the run with AiAbortedError (also for on-device tasks: the caller asked to stop). */
  signal?: AbortSignal;
  /** Called before each cloud try of this run. */
  onAttempt?: (info: AttemptInfo) => void;
  /** Skip the on-device model for this call. */
  forceCloud?: boolean;
  /** Never use the cloud for this call (privacy or offline). Falls back to the task's rule. */
  deviceOnly?: boolean;
  /**
   * Wave 12: the user approved sending this very payload to the cloud (the report dialog). Lifts the
   * private-data clamp for this one call of a PRIVATE_TASKS task (coachTurns). Never set it without
   * that approval.
   */
  consented?: boolean;
  /**
   * v0.3: answer from the task's prefilter and rule only, no model call (recorded with source
   * 'rule'). The layer-1 classification of a turn uses it. Ignored by tasks without a rule.
   */
  ruleOnly?: boolean;
  /**
   * v0.3, DIRECT_TASKS only: the engines to try, in this order, within one deadline. Normally
   * ['cloud'] (a miss is the session's to ask again, never the device too: the deadline is spent);
   * after a switch with `routing.deviceBrain` true: ['device']. 'cloud' is refused (AiMissError
   * 'refused') for AUDIO_TASKS always; HYBRID_TASKS may always use it. Default ['device'].
   */
  engines?: readonly BrainEngine[];
  /**
   * v0.3, DIRECT_TASKS only: overall deadline in ms, covering every engine listed together; default
   * from routing.brain / routing.hearing (by the first engine). A network error of the cloud brain is
   * a miss with reason 'offline'.
   */
  deadlineMs?: number;
  /**
   * v0.3: a speculative call (hearTurn); recorded with CallRecord.speculative. When the caller aborts
   * it (signal) before it answered, the client records it with `discarded: true` (and ok false). A
   * speculative call that answered is recorded as an ordinary on-device call even if the session then
   * does not use the result (the model did run on the device).
   */
  speculative?: boolean;
}

/** Thrown by AiClient.run when no backend and no rule could answer. */
export class AiUnavailableError extends Error {
  constructor(public readonly task: TaskName, message: string) {
    super(message);
    this.name = 'AiUnavailableError';
  }
}

/** v0.3: why an engine did not answer. The session's engine switching reads it. */
export type MissReason =
  | 'timeout'     // the deadline passed
  | 'quota'       // HTTP 429 (free tier): switch at once
  | 'offline'     // no network for the cloud engine: switch at once
  | 'unavailable' // the engine does not exist here (no Nano, no audio input, no Firebase)
  | 'badOutput'   // unparseable JSON or schema violation (content-guard rejections are NOT misses: they come back as guardNote)
  | 'refused'     // the privacy rules forbid this engine for this task
  | 'error';      // anything else

/**
 * v0.3: a DIRECT_TASKS call that no engine answered. `engine` is the last engine tried (null when
 * none was tried). Extends AiUnavailableError so old `instanceof AiUnavailableError` checks still hold.
 */
export class AiMissError extends AiUnavailableError {
  constructor(task: TaskName, public readonly engine: BrainEngine | null, public readonly reason: MissReason, message: string) {
    super(task, message);
    this.name = 'AiMissError';
  }
}

/** Thrown when the caller's AbortSignal stopped the call. Not a failure: do not retry or fall back. */
export class AiAbortedError extends Error {
  constructor(public readonly task: TaskName) {
    super(`${task} was cancelled`);
    this.name = 'AiAbortedError';
  }
}

export interface AiClient {
  /**
   * Runs one task. Records telemetry. Never rejects for on-device tasks that have a deterministic
   * fallback: on-device error → cloud (unless deviceOnly or offline) → rule. Cloud-only tasks
   * reject with AiUnavailableError when offline or when the whole model chain fails, and with
   * AiAbortedError when opts.signal aborts. v0.3 DIRECT_TASKS have no rule: they walk
   * opts.engines within the deadline and reject with AiMissError when none answers.
   */
  run<K extends TaskName>(task: K, input: TaskIO[K]['in'], opts?: RunOpts): Promise<AiResult<TaskIO[K]['out']>>;
  /**
   * Streams cloud TTS audio for one line as it is generated, for a low time-to-first-audio.
   * Yields one or more chunks. Throws AiUnavailableError when offline or when the voice model
   * fails, and AiAbortedError when opts.signal aborts (the caller asked to stop: do not fall back).
   * Records no telemetry: the Speaker records one 'speak' call for each line it actually plays with
   * the cloud voice, so prefetched lines that are never spoken are not counted.
   */
  speakStream(text: string, opts?: RunOpts): AsyncIterable<SpeechChunk>;
  /** Creates and discards one on-device session so the first real call is not cold. Safe to call repeatedly. */
  warmUp(): Promise<void>;
  /**
   * v0.3: creates the device brain's base session for this interview (system prompt + notes +
   * few-shot in initialPrompts; later calls clone() it) and the hearing session (audio input).
   * Called by the session at Start when the device engine may be used; best effort, never rejects;
   * a later call with other notes replaces both. Optional: clients without a device brain (the
   * rule-only fake, test fakes) leave it out.
   */
  prepareInterview?(notes: BrainNotes): Promise<void>;
}

export interface SpeechChunk {
  data: ArrayBuffer;
  /** As reported by the API, e.g. 'audio/L16;codec=pcm;rate=24000' (raw 16-bit mono PCM) or 'audio/wav'. */
  mimeType: string;
}

/** State of the on-device model on this machine, with plain text for the Setup screen. */
export type OnDeviceState =
  | 'unsupported'      // no LanguageModel API in this browser
  | 'unavailable'      // API present, but this device can't run the model
  | 'downloadable'
  | 'downloading'
  | 'available'
  | 'not_responding';  // availability() did not answer within the timeout

export interface Readiness {
  onDevice(): Promise<OnDeviceState>;
  /**
   * v0.3: can Gemini Nano take AUDIO input here (LanguageModel.availability with expectedInputs
   * audio + text en)? 'available' = hearTurn and the Chinese hold work without a download.
   */
  onDeviceAudio(): Promise<OnDeviceState>;
  /** Must be called from a user gesture. Progress is 0–1. Resolves when the model is ready. */
  downloadOnDevice(onProgress: (fraction: number) => void): Promise<void>;
  /** True when Firebase is reachable and App Check issues a token. Makes no model request. */
  cloud(): Promise<boolean>;
  /**
   * Wave 12b: the local speech server (LOCAL_SPEECH_SERVER) on this computer: its model name when
   * it answers /health within 1.5 s, else null. Probed only where `speechServerAllowed()` is true.
   * Optional: clients without it (the fake, test fakes) report no server.
   */
  speechServer?(): Promise<{ model: string; device: string | null } | null>;
}
