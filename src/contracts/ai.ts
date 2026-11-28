// AI layer contract. One entry per AI task. Each task runs in exactly one place (wave 13, no
// fallback): cloud Gemini on its one model, Gemini Nano on this computer, or (hearTurn) the speech
// engine the user chose in Setup. See CLOUD_TASKS and DEVICE_TASKS in config.ts.

import type { ApproachQuality, CodeReview, InterviewerStyle, CheckItem, CheckState, TurnLang } from './interview';
import type { Difficulty, Problem } from './problem';
import type { ReportAi, SolutionVersion, TurnCoaching } from './report';
import type { AiSource } from './telemetry';

export type TaskName =
  | 'interviewerAct' | 'howToSay' | 'coachTurns' | 'reviewCode' | 'finalReport' | 'generateProblem' | 'speak' // cloud Gemini
  | 'refineTurn' | 'polishEnglish'                                                                          // Gemini Nano
  | 'hearTurn';                                                                                             // the chosen speech engine

/** Tasks run through AiClient.run. The interviewer's voice ('speak') streams through AiClient.speakStream. */
export type RunTaskName = Exclude<TaskName, 'speak'>;

/**
 * The speech engine of an interview, chosen once in Setup. 'whisper' = Whisper large-v3-turbo on
 * the local speech server (LOCAL_SPEECH_SERVER, the user's own GPU); 'nano' = Gemini Nano's audio
 * input in Chrome (Prompt API). It hears everything in that interview; there is no second engine.
 */
export type SpeechEngine = 'whisper' | 'nano';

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

/** One line of recent conversation given to a model as context. */
export interface Turn {
  who: 'you' | 'interviewer';
  text: string;
}

export interface TaskIO {
  /** A slightly better way to say what the candidate just said, or nothing when it was fine. Gemini Nano, background. */
  polishEnglish: {
    in: { utterance: string };
    out: {
      /** The phrase worth changing, copied from the utterance; null when nothing to improve. */
      said: string | null;
      better: string | null;
      why: string | null;
    };
  };

  /**
   * Chinese help: what the candidate said in Chinese while holding the Chinese button, as the
   * chosen speech engine wrote it, said the way a fluent engineer would say it in English. The
   * heard Chinese may hold sound-alike errors ("之真" for "指针"): the model guesses the intended
   * words from the sound, the problem and its vocabulary. Cloud Gemini.
   */
  howToSay: {
    in: {
      /** The held speech as heard: Chinese, maybe with English terms. */
      zh: string;
      recent: Turn[];
      problemTitle: string;
      /** The problem's technical vocabulary, to resolve sound-alike words. */
      vocabulary: string[];
    };
    out: {
      say: string;
      alts: string[];
      /** The Chinese as the model understood it (shown in place of the heard text); absent when it gave none. */
      meant?: string;
    };
  };

  /**
   * The report's English coaching for every substantive candidate turn: what they meant and a
   * better way to say it. One cloud call for the whole interview, beside finalReport. The model
   * leaves out turns with nothing to improve ("Okay.", "Go ahead"). Never about accent or speed;
   * never about the technical content.
   */
  coachTurns: {
    in: {
      problemTitle: string;
      /** Candidate turns in order. `before` = the interviewer line the turn replies to, or null. */
      turns: { id: string; text: string; before: string | null }[];
    };
    out: { items: TurnCoaching[] };
  };

  /** Cloud. Called after every hidden test passes. Sends code + problem, nothing spoken. */
  reviewCode: {
    in: {
      statement: string;
      entry: string;
      code: string;
      approaches: { id: string; name: string; time: string; space: string; tier: string }[];
    };
    out: CodeReview;
  };

  /** Cloud. Written right after the interview, beside coachTurns and reviewCode. */
  finalReport: {
    in: ReportInput;
    out: ReportAi;
  };

  /** Cloud. Writes the hidden notes, reference solution and tests for a pasted or new problem. */
  generateProblem: {
    in: { pasted?: string; topic?: string; difficulty?: Difficulty };
    out: Problem;
  };

  /**
   * The model interviewer. One cloud call per closed candidate turn (`turn`), or per session
   * moment (`note`: the hidden tests finished, a long silence).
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

  /** Gemini Nano, background: the turn as heard with obvious recognition errors fixed, nothing else changed. */
  refineTurn: {
    /** `problemTitle` and `statement` give the words their context (without them "lines" became "container"). */
    in: { text: string; vocabulary: string[]; problemTitle: string; statement: string };
    out: { text: string };
  };

  /**
   * Hears a stretch of the candidate's audio with the interview's speech engine (`engine`), and only
   * with it: the live captions, the text of each turn, the Chinese hold and the Setup mic test. A
   * failure or an empty text rejects with AiMissError; the caller may ask the same engine again.
   * Never another recogniser's text, never the other engine.
   */
  hearTurn: {
    in: {
      engine: SpeechEngine;
      /** audio/wav, 16 kHz mono 16-bit PCM, at most 30 s. Longer stretches are heard in pieces by the caller. */
      audio: Blob;
      durationMs: number;
      /** Words to listen for: problem nouns, entry and parameter names, identifiers in the code, spoken forms ("dp of i", "minus one", "line eleven"). At most 80. */
      vocabulary: string[];
      /** 'turn': an English turn. 'zhHold': the Chinese help hold (Mandarin, maybe with English terms). */
      purpose: 'turn' | 'zhHold';
    };
    out: {
      /** What was said, as the engine wrote it; '' when the engine heard no words. */
      text: string;
      /** 'en': no Han characters; 'zh': mostly Han; 'mixed': Han and English words. Decided in code, never by the model. */
      lang: TurnLang;
      /** The transcript as spoken when lang is 'zh' or 'mixed' (the line's hover); null for 'en'. */
      original: string | null;
      /** The engine that heard it: always the one asked for. */
      engine: SpeechEngine;
    };
  };
}

/** What the hearing session knows about the interview before the first turn (Nano engine only). */
export interface HearingNotes {
  title: string;
  statement: string;
  /** The words to listen for, as in hearTurn's input. */
  vocabulary: string[];
}

/** Exactly what is sent to the cloud for the final report. */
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
  /** Aborting rejects the run with AiAbortedError: the caller asked to stop. */
  signal?: AbortSignal;
  /** Called before each cloud try of this run. */
  onAttempt?: (info: AttemptInfo) => void;
  /** hearTurn only: overall deadline in ms; default routing.hearing.deadlineMs. */
  deadlineMs?: number;
  /**
   * hearTurn only: a caption heard while the turn is still open; it waits behind interactive work
   * on Gemini Nano. Recorded with CallRecord.speculative; aborted before it answered, it is recorded
   * with `discarded: true` (and ok false).
   */
  speculative?: boolean;
}

/** Thrown by AiClient.run when the task's one engine did not answer. Retrying the same call is allowed. */
export class AiUnavailableError extends Error {
  constructor(public readonly task: TaskName, message: string) {
    super(message);
    this.name = 'AiUnavailableError';
  }
}

/** Why the speech engine did not hear a clip, for the error line. */
export type MissReason =
  | 'timeout'     // the deadline passed
  | 'offline'     // the speech server could not be reached
  | 'unavailable' // the engine is not ready here (no Nano audio input, no speech server)
  | 'badOutput'   // nothing usable came back (a runaway, a malformed reply)
  | 'quota'       // HTTP 429
  | 'error';      // anything else

/** A hearTurn call the chosen speech engine did not answer. */
export class AiMissError extends AiUnavailableError {
  constructor(task: TaskName, public readonly engine: SpeechEngine | null, public readonly reason: MissReason, message: string) {
    super(task, message);
    this.name = 'AiMissError';
  }
}

/** Thrown when the caller's AbortSignal stopped the call. Not a failure: do not retry. */
export class AiAbortedError extends Error {
  constructor(public readonly task: TaskName) {
    super(`${task} was cancelled`);
    this.name = 'AiAbortedError';
  }
}

export interface AiClient {
  /**
   * Runs one task on its one engine and records telemetry. Rejects with AiUnavailableError when that
   * engine did not answer (offline, not ready, a failure, an unusable answer: AiMissError for
   * hearTurn) and with AiAbortedError when opts.signal aborts. Nothing else is asked instead.
   */
  run<K extends RunTaskName>(task: K, input: TaskIO[K]['in'], opts?: RunOpts): Promise<AiResult<TaskIO[K]['out']>>;
  /**
   * Streams cloud TTS audio for one line as it is generated, for a low time-to-first-audio.
   * Yields one or more chunks. Throws AiUnavailableError when offline or when the voice model
   * fails, and AiAbortedError when opts.signal aborts.
   * Records no telemetry: the Speaker records one 'speak' call for each line it actually plays,
   * so prefetched lines that are never spoken are not counted.
   */
  speakStream(text: string, opts?: RunOpts): AsyncIterable<SpeechChunk>;
  /** Creates and discards one Gemini Nano session so the first real call is not cold. Safe to call repeatedly. */
  warmUp(): Promise<void>;
  /**
   * Nano engine: creates this interview's hearing session (audio input; later calls clone it), so
   * the first caption does not pay for it. Called at Start; best effort, never rejects; a later call
   * with other notes replaces it. Test fakes may leave it out.
   */
  prepareInterview?(notes: HearingNotes): Promise<void>;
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
   * Can Gemini Nano take AUDIO input here (LanguageModel.availability with expectedInputs audio +
   * text en)? 'available' = the Nano speech engine works without a download.
   */
  onDeviceAudio(): Promise<OnDeviceState>;
  /** Must be called from a user gesture. Progress is 0–1. Resolves when the model is ready. */
  downloadOnDevice(onProgress: (fraction: number) => void): Promise<void>;
  /**
   * Must be called from a user gesture: downloads what Gemini Nano needs for audio input (a session
   * created with expectedInputs audio + text en, with a download monitor). Progress is 0–1. Resolves
   * when onDeviceAudio() is 'available'; rejects otherwise.
   */
  downloadOnDeviceAudio(onProgress: (fraction: number) => void): Promise<void>;
  /** True when Firebase is reachable and App Check issues a token. Makes no model request. */
  cloud(): Promise<boolean>;
  /**
   * The local speech server (LOCAL_SPEECH_SERVER): its model name and device when it answers
   * /health within 1.5 s, else null.
   */
  speechServer(): Promise<{ model: string; device: string | null } | null>;
}
