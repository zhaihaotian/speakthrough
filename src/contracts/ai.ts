// AI layer contract. One entry per AI task; the client routes each call to the on-device model
// (Gemini Nano through Firebase AI Logic hybrid inference) or to cloud Gemini.

import type { ApproachMatch, CodeReview, InterviewerMove, InterviewerStyle, PendingAsk, UtteranceCategory, CheckItem, CheckState } from './interview';
import type { Difficulty, Problem } from './problem';
import type { ReportAi, SolutionVersion } from './report';
import type { AiSource } from './telemetry';

export type TaskName =
  | 'classifyUtterance' | 'classifyApproach' | 'answerClarification' | 'interviewerReply'
  | 'pickHint' | 'polishEnglish' | 'howToSay' | 'pickFollowUp'           // on-device by default
  | 'reviewCode' | 'finalReport' | 'generateProblem' | 'speak';          // cloud only

export const ON_DEVICE_TASKS: readonly TaskName[] = [
  'classifyUtterance', 'classifyApproach', 'answerClarification', 'interviewerReply',
  'pickHint', 'polishEnglish', 'howToSay', 'pickFollowUp',
];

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
    in: { english: string; recent: Turn[] };
    out: { say: string; alts: string[] };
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
}

/** Thrown by AiClient.run when no backend and no rule could answer. */
export class AiUnavailableError extends Error {
  constructor(public readonly task: TaskName, message: string) {
    super(message);
    this.name = 'AiUnavailableError';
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
   * AiAbortedError when opts.signal aborts.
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
  /** Must be called from a user gesture. Progress is 0–1. Resolves when the model is ready. */
  downloadOnDevice(onProgress: (fraction: number) => void): Promise<void>;
  /** True when Firebase is reachable and App Check issues a token. Makes no model request. */
  cloud(): Promise<boolean>;
}
