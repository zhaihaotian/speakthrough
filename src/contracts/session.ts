// Session contract: what the interview room UI renders (SessionView) and what it can do
// (SessionActions). The controller in src/session owns the state; UI components are pure views.

import type { AiClient, OnDeviceState, ReportInput } from './ai';
import type { RoutingPolicy } from './config';
import type { Checklist, InterviewerMove, InterviewerStyle } from './interview';
import type { Problem, ProblemNotes, PublicProblem } from './problem';
import type { Report, SolutionVersion } from './report';
import type { CodeRunner, JudgeResult, RunResult, RunnerStatus } from './runner';
import type { Speaker, SpeechInput, ZhHelp } from './speech';
import type { AiSource, Meter, MeterSnapshot, PrivacyEntry } from './telemetry';

export interface TranscriptLine {
  id: string;
  /** Seconds since the interview started. */
  t: number;
  who: 'you' | 'interviewer' | 'system';
  text: string;
  /** Candidate lines: what the utterance was taken as ('thinking aloud', 'question', 'approach · optimal'). */
  tag: string | null;
  /** Interviewer lines: where the words came from. 'bank' = prewritten (opening, canonical lines). */
  source: AiSource | 'bank' | null;
  latencyMs: number | null;
  /** Interviewer lines that are hints: the rung (1–5). */
  hintLevel: number | null;
  /** Candidate lines the system was unsure about: show "Ask the interviewer?". */
  askChip: boolean;
  /** Typed in the message box instead of spoken. */
  typed: boolean;
}

export interface CoachTip {
  id: string;
  t: number;
  /** tip: "You said … → Try …". howto: answer to Chinese help or "how do you say…". */
  kind: 'tip' | 'howto';
  said: string | null;
  zh: string | null;
  better: string;
  alts: string[];
  why: string | null;
  source: AiSource;
}

export type MicView =
  | 'off' | 'listening' | 'speaking' /* the interviewer is speaking */ | 'thinking' /* waiting on the model */
  | 'zh' /* Chinese help key held */ | 'muted' | 'denied' | 'unsupported';

export type SessionStatus = 'idle' | 'preparing' | 'live' | 'finishing' | 'ended';

export type ReportState =
  | 'none'
  | 'confirm'      // showing the exact payload; waiting for the user to allow the upload
  | 'generating'
  | 'ready'
  | 'deferred'     // offline: local short report shown; full report can be generated later
  | 'error';

export interface SessionView {
  id: string;
  status: SessionStatus;
  problem: PublicProblem;
  style: InterviewerStyle;
  elapsedSec: number;
  /** null in practice mode. */
  totalSec: number | null;

  mic: MicView;
  /** Interim speech text ('' when silent). While mic is 'zh' this is the Chinese being spoken. */
  liveCaption: string;
  /** True when speech recognition runs on this device. */
  speechLocal: boolean;
  voiceMuted: boolean;

  lines: TranscriptLine[];
  tips: CoachTip[];
  hints: { used: number; max: number; lastText: string | null };

  code: string;
  /** Number of "I'm done" snapshots so far (0 = none; shows as v1, v2…). */
  version: number;
  runner: RunnerStatus;
  running: boolean;
  judging: boolean;
  runResult: RunResult | null;
  customInputs: string[];

  meter: MeterSnapshot;
  privacyLog: PrivacyEntry[];
  offline: boolean;
  onDevice: OnDeviceState;
  /** True when on-device tasks are going to the cloud because this machine has no on-device model. */
  cloudMode: boolean;
  /** True when the candidate said they wear headphones (they may talk over the interviewer). */
  headphones: boolean;
  /** True once the interviewer has started wrapping up (self-assessment onwards). */
  wrapUp: boolean;

  /** Demo/debug panels (hidden notes, checklist, hidden-test results). Off for real practice. */
  debug: {
    enabled: boolean;
    checklist: Checklist;
    notes: ProblemNotes | null;
    lastJudge: JudgeResult | null;
    lastMove: InterviewerMove | null;
  };

  report: {
    state: ReportState;
    /** Exactly what would be uploaded; shown in the confirm dialog. */
    payload: ReportInput | null;
    report: Report | null;
    error: string | null;
    /** Progress text while generating, e.g. "The cloud model is busy. Trying again (2 of 3)…"; null otherwise. */
    note: string | null;
  };
}

export interface SessionActions {
  /** Starts timers, the microphone and the opening line. Call from a user gesture. */
  start(): Promise<void>;
  setCode(code: string): void;
  run(): Promise<void>;
  addCustomInput(text: string): void;
  removeCustomInput(index: number): void;
  /** The "I'm done" button. Same effect as saying it. */
  done(): void;
  /** Ctrl+Enter (no id: the latest candidate line) or the "Ask the interviewer?" chip (that line). */
  ask(lineId?: string): void;
  /** A typed message, treated exactly like a spoken utterance. */
  say(text: string): void;
  /** Replay an interviewer line; rate 0.8 = slower. */
  replay(lineId: string, rate?: number): void;
  /** Hold-key Chinese help. */
  zhBegin(): void;
  zhEnd(): void;
  /** Typed Chinese (or "how do you say …"). */
  zhText(text: string): void;
  toggleMic(): void;
  setVoiceMuted(muted: boolean): void;
  /** "End interview": moves to the self-assessment and wrap-up. Calling it again skips straight to the report. */
  end(): void;
  /** The user allowed the upload shown in report.payload. */
  confirmReport(): void;
  /** The user declined the upload: build the local short report instead. */
  declineReport(): void;
  retryReport(): void;
  setDebug(enabled: boolean): void;
  /** Stops the microphone, the voice, timers and the runner job. */
  dispose(): void;
}

export interface SessionStore {
  getState(): SessionView;
  subscribe(cb: () => void): () => void;
  actions: SessionActions;
}

/** Everything a finished session leaves behind. Stored in IndexedDB on this device only. */
export interface SessionRecord {
  id: string;
  problemId: string;
  problemTitle: string;
  startedAt: number;
  durationSec: number;
  style: InterviewerStyle;
  lines: TranscriptLine[];
  tips: CoachTip[];
  versions: SolutionVersion[];
  checklist: Checklist;
  moves: { t: number; move: InterviewerMove }[];
  /** Kept so a deferred report can be generated later. */
  reportInput: ReportInput | null;
  report: Report | null;
}

export interface SessionDeps {
  problem: Problem;
  style: InterviewerStyle;
  ai: AiClient;
  speech: SpeechInput;
  speaker: Speaker;
  zh: ZhHelp;
  runner: CodeRunner;
  meter: Meter;
  routing: () => RoutingPolicy;
  online: () => boolean;
  onDevice: OnDeviceState;
  /**
   * Saves the session. Called when the interview ends (with the on-device report, so closing the
   * tab at the consent dialog loses nothing) and again whenever a better report replaces it.
   * Must be idempotent by record id.
   */
  persist: (record: SessionRecord) => Promise<void>;
  /** Injectable clock in ms (default performance.now) and timers, so tests can drive time. */
  now?: () => number;
  setInterval?: (cb: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  /** Start with the debug panels on (demo mode). */
  debug?: boolean;
  /** True when the candidate wears headphones: the mic stays live while the interviewer speaks (barge-in). */
  headphones?: boolean;
  /** True when private tasks are allowed to use the cloud (no on-device model and the user agreed). Default false. */
  cloudMode?: boolean;
  /** Initial state of the voice toggle. Default false. */
  voiceMuted?: boolean;
}
