// Session contract: what the interview room UI renders (SessionView) and what it can do
// (SessionActions). The controller in src/session owns the state; UI components are pure views.

import type { AiClient, ReportInput, SpeechEngine } from './ai';
import type { RoutingPolicy } from './config';
import type { Checklist, InterviewerMove, InterviewerStyle, TurnLang } from './interview';
import type { Problem, ProblemNotes, PublicProblem } from './problem';
import type { Report, SolutionVersion } from './report';
import type { CodeRunner, JudgeResult, RunResult, RunnerStatus } from './runner';
import type { Speaker, SpeechInput } from './speech';
import type { AiSource, Meter, MeterSnapshot, PrivacyEntry } from './telemetry';

export interface TranscriptLine {
  id: string;
  /** Seconds since the interview started. */
  t: number;
  who: 'you' | 'interviewer' | 'system';
  text: string;
  /** Candidate lines: what the utterance was taken as ('thinking aloud', 'question', 'approach · optimal'). */
  tag: string | null;
  /** Interviewer lines: where the words came from. 'bank' = a fixed line (opening, time warnings). */
  source: AiSource | 'bank' | null;
  latencyMs: number | null;
  /** Interviewer lines that are hints: the rung (1–5). */
  hintLevel: number | null;
  /** Sent as text through `actions.say` (the test API) instead of spoken. */
  typed: boolean;
  // ---- Optional: absent = the value after '='. ----------------------------------------------
  /** Candidate lines: the turn is still open and the line grows in place with each caption (= false). */
  open?: boolean;
  /** Candidate lines: 'draft' = a live caption (lighter tone); 'heard' = the turn's final text (= 'draft' while open, else 'heard'). */
  stage?: 'draft' | 'heard';
  /** Candidate lines: who heard it ('on_device' for both engines) or who refined it (= null). */
  heardBy?: AiSource | null;
  /** Candidate lines: the heard text that `refineTurn` replaced in `text`. Null or absent = not changed. */
  heardLocal?: string | null;
  /** Candidate lines: the speech engine that heard the line (= null for typed lines). */
  heardWith?: SpeechEngine | null;
  /** Candidate lines: 'zh' / 'mixed' = said in Chinese; shows a "said in Chinese" tag (= 'en'). */
  lang?: TurnLang;
  /** Interviewer lines: 'brain' = the interviewer model's words; 'bank' = a fixed line (= 'bank'). */
  words?: 'bank' | 'brain';
}

export interface CoachTip {
  id: string;
  t: number;
  /** tip: "You said … → Try …". howto: the English for what the candidate said in Chinese. */
  kind: 'tip' | 'howto';
  said: string | null;
  zh: string | null;
  better: string;
  alts: string[];
  why: string | null;
  /** Where the answer was written; null while a how-to-say card waits for it. */
  source: AiSource | null;
}

export type MicView =
  | 'off' | 'listening' | 'speaking' /* the interviewer is speaking */ | 'thinking' /* waiting on the model */
  | 'zh' /* Chinese help key held */ | 'denied';

export type SessionStatus = 'idle' | 'preparing' | 'live' | 'finishing' | 'ended';

/** The report is written by cloud Gemini as soon as the interview ends; a failure offers Retry. */
export type ReportState = 'none' | 'generating' | 'ready' | 'error';

/** The interviewer, for the room. */
export interface InterviewerView {
  /** An interviewer model call for a closed turn is in flight: show "interviewer is thinking". */
  thinking: boolean;
}

export interface SessionView {
  id: string;
  status: SessionStatus;
  problem: PublicProblem;
  style: InterviewerStyle;
  elapsedSec: number;
  /** null in practice mode. */
  totalSec: number | null;

  mic: MicView;
  /** The live caption of the open turn, or of the Chinese hold while mic is 'zh' ('' when none). */
  liveCaption: string;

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
  /** True once the interviewer has started wrapping up (self-assessment onwards). */
  wrapUp: boolean;
  // ---- Optional for older fixtures; the session always sets them. ------------------------------
  /** The interviewer. Absent = { thinking: false }. */
  interviewer?: InterviewerView;
  /** A candidate turn is open (the interviewer waits). Absent = false. */
  turnOpen?: boolean;
  /**
   * Ask / Ctrl+Enter has a turn to answer now: one is open with words, the newest one is still
   * being heard, or the newest one got no reply in the interviewer's own words (the call failed,
   * or the interviewer stayed silent; a scripted line such as a time warning is no reply) and the
   * interviewer is neither thinking nor speaking. Absent = true while live.
   */
  askable?: boolean;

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
    /** The finalReport input, kept so Retry sends the same request. */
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
  /**
   * Ask / Ctrl+Enter: the latest candidate turn is the interviewer's to answer now. A turn that got
   * no reply is asked about again (closedBy 'ask'); after a reply it does nothing.
   */
  ask(): void;
  /** A typed message, treated exactly like a spoken utterance. */
  say(text: string): void;
  /** Replay an interviewer line; rate 0.8 = slower. */
  replay(lineId: string, rate?: number): void;
  /** Hold-key Chinese help. */
  zhBegin(): void;
  zhEnd(): void;
  /** "End interview": moves to the self-assessment and wrap-up. Calling it again skips straight to the report. */
  end(): void;
  /** After a failed report: the same finalReport request again. */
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
  /** The finalReport input of this session. */
  reportInput: ReportInput | null;
  report: Report | null;
}

export interface SessionDeps {
  problem: Problem;
  style: InterviewerStyle;
  ai: AiClient;
  speech: SpeechInput;
  speaker: Speaker;
  runner: CodeRunner;
  meter: Meter;
  routing: () => RoutingPolicy;
  online: () => boolean;
  /** The speech engine chosen in Setup: it hears every turn and the Chinese hold of this interview. */
  speechEngine: SpeechEngine;
  /**
   * Saves the session. Called when the interview ends (with no report yet, so closing the tab while
   * the report is written loses nothing) and again when the report is ready. Idempotent by record id.
   */
  persist: (record: SessionRecord) => Promise<void>;
  /** Injectable clock in ms (default performance.now) and timers, so tests can drive time. */
  now?: () => number;
  setInterval?: (cb: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  /** Start with the debug panels on (demo mode). */
  debug?: boolean;
}
