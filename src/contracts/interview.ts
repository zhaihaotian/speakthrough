// Interviewer contract (SPEC section 4). The interviewer is the model (task `interviewerAct`,
// src/session/lead): the policy here is deterministic code that keeps the facts (checklist, hints,
// follow-ups, hidden tests, phase, time) and executes the model's decision as it is.

import type { InterviewerAct } from './ai';
import type { Problem } from './problem';

export type CheckItem = 'clarify' | 'approach' | 'complexity' | 'edgeCases' | 'verify' | 'hiddenTests' | 'followUp';

export const CHECK_ITEMS: readonly CheckItem[] = [
  'clarify', 'approach', 'complexity', 'edgeCases', 'verify', 'hiddenTests', 'followUp',
];

/**
 * A check is recorded only when the item is really covered. In particular `hiddenTests` is set
 * only when every hidden test passes (too slow still counts as passing); failed attempts are not
 * a covered item.
 */
export const CHECK_LABELS: Record<CheckItem, string> = {
  clarify: 'Clarified the problem',
  approach: 'Approach agreed',
  complexity: 'Time & space complexity',
  edgeCases: 'Edge cases named',
  verify: 'Traced or tested by hand',
  hiddenTests: 'Passes hidden tests',
  followUp: 'Follow-up discussed',
};

/**
 * Wave 12 (the owner did not know what "Edge cases covered" meant): one plain sentence per item,
 * shown under its label in the report and as the hover text of the room's checklist card.
 */
export const CHECK_HELP: Record<CheckItem, string> = {
  clarify: 'You asked about the input or the rules before solving.',
  approach: 'You explained how you would solve it, and the interviewer agreed.',
  complexity: 'You stated the time and the space cost (big-O).',
  edgeCases: 'You named unusual inputs that could break the code, such as an empty list or a single item.',
  verify: 'You walked through the code with an example, or ran it, before saying you were done.',
  hiddenTests: 'Your code passed every hidden test.',
  followUp: 'You talked a follow-up question through with the interviewer.',
};

export interface CheckState {
  /** Seconds since the interview started when the item was (last) covered. */
  at: number;
  /** 'candidate' = did it unprompted; 'interviewer' = only after being asked. Unprompted scores higher. */
  by: 'candidate' | 'interviewer';
  /** Short human text for the checklist card and the report: 'O(n) time, O(k) space · you said it'. */
  detail: string;
}

export type Checklist = Partial<Record<CheckItem, CheckState>> & { hintsUsed: number; stuckSec: number };

export interface InterviewerStyle {
  /** google: 1 problem + follow-ups, 45 min. meta: 2 problems, 40 min (P1). practice: untimed. */
  format: 'google' | 'meta' | 'practice';
  strictness: 'strict' | 'collaborative';
  /** false = Google Doc style: no Run button, trace by hand only. */
  allowRun: boolean;
}

export interface InterviewerConfig {
  /** Interview length in seconds; null in practice mode. */
  totalSec: number | null;
  stuckAfterSec: number;
  /** Seconds-left checkpoints, descending: [900, 600]. */
  warnAtSecLeft: number[];
  maxHintLevel: number;
}

export const DEFAULT_STYLE: InterviewerStyle = { format: 'google', strictness: 'strict', allowRun: true };

export function totalSecFor(format: InterviewerStyle['format']): number | null {
  if (format === 'google') return 45 * 60;
  if (format === 'meta') return 40 * 60;
  return null;
}

/** Filler words. A turn made only of these ("um", "uh ah", "hmm") never reaches the interviewer. */
export const FILLER_WORDS: readonly string[] = ['um', 'umm', 'uh', 'uhh', 'ah', 'er', 'erm', 'hmm', 'mm', 'mhm'];

export type ApproachQuality = 'optimal' | 'better' | 'brute' | 'wrong' | 'unclear';

export interface ApproachMatch {
  /** Problem.hidden.approaches[].id, or null when it matches none of them. */
  id: string | null;
  quality: ApproachQuality;
}

/** What the interviewer is waiting for the candidate to answer. */
export type PendingAsk = 'selfAssess';

export type InterviewerMove =
  | 'silent'       // say nothing (the default while the candidate thinks aloud or codes)
  | 'opening'      // greeting + length + problem + "ask questions, think out loud"
  | 'react'        // the model's reply to what the candidate said
  | 'hint'         // a hint the model gave (Decision.hintLevel says which rung)
  | 'followUp'     // a follow-up question from the problem's list
  | 'timeWarning'  // "We have about 10 minutes left."
  | 'ack'          // a short neutral acknowledgement
  | 'selfAssess'   // "How do you think it went?"
  | 'wrapUp';      // the last line before the interview ends

export type InterviewPhase = 'opening' | 'discussing' | 'coding' | 'afterDone' | 'followUp' | 'wrapUp' | 'ended';

/**
 * How the candidate's code crashed on one test, parsed by src/session/versions.ts from the harness
 * error text. The harness writes `"<Type>: <message>"` on the first line, then up to three frames of
 * the candidate's file as `"  line <N>, in <function>"`, innermost last. `"Timed out after N s"`
 * becomes type 'Timeout'. Example (evidence v1): IndexError / 'list index out of range' / 10 /
 * 'dp[i] = min(dp[i] , dp[i - value] + 1)'.
 */
export interface CrashInfo {
  /** Exception class name ('IndexError', 'RecursionError'), or 'Timeout'. */
  type: string;
  /** Python's message ('list index out of range'); '' when there is none. */
  message: string;
  /** 1-based line of the innermost frame in the candidate's code; null when no frame is in their file. */
  line: number | null;
  /** That line of the JUDGED code (not the editor now), trimmed, at most 120 characters; null when line is null. */
  lineText: string | null;
}

/** Result of the silent hidden-test run, as the policy needs it. Built from runner JudgeResult. */
export interface JudgeSummary {
  passed: number;
  total: number;
  allPassed: boolean;
  /** Correct, but the large input ran far slower than the reference solution (or timed out). */
  tooSlow: boolean;
  /** Syntax error or crash before any test ran (the code did not load); the message, else null. */
  error: string | null;
  /**
   * The failing test with the shortest input. `got` is the repr of the returned value, or (old
   * wording, kept for compatibility) 'an error' / 'nothing (it keeps running)' / 'no result' when
   * it returned nothing. Read `crash` for the real failure: a crash is never phrased as
   * "what does your code return".
   */
  shortestFail: {
    input: string;
    expected: string;
    got: string;
    edgeId: string | null;
    /** v0.3: set when this test raised or timed out; null when it returned a wrong value. Absent = unknown (old fixtures). */
    crash?: CrashInfo | null;
  } | null;
  /** v0.3: number of failing tests that raised or timed out (0..total). Absent = unknown. */
  crashed?: number;
}

/** Cloud review of code that already passes every hidden test. */
export interface CodeReview {
  time: string;
  space: string;
  /** True when time and space match an optimal approach of the problem. */
  optimal: boolean;
  approachId: string | null;
  /** Up to 3 short code-quality notes for the report. */
  quality: string[];
  /** One short sentence the interviewer can open with: "Nice, that's clean." */
  praise: string;
}

/** Events the session controller feeds to the policy. `at` is seconds since the interview started. */
export type PolicyEvent =
  | { kind: 'start'; at: number }
  | { kind: 'codeChanged'; at: number; lines: number; chars: number }
  | { kind: 'doneButton'; at: number }
  /**
   * `version` is the code version that was judged (1, 2, …). `result` is null when the hidden tests
   * could not be run at all (the runner failed, not the candidate's code): the policy must not blame
   * the code, and a later "I'm done" may try again.
   */
  | { kind: 'judged'; at: number; version: number; result: JudgeSummary | null }
  | { kind: 'tick'; at: number }
  | { kind: 'endPressed'; at: number }
  /**
   * One closed candidate turn and the interviewer model's decision about it. `heardAt` = the turn's
   * last voiced moment (seconds; never after `at`). `act` is null when the model gave no decision
   * (the call failed twice, or the turn was not sent because a newer one was already waiting).
   */
  | { kind: 'turn'; at: number; heardAt: number; turn: CandidateTurn; act: InterviewerAct | null; latencyMs: number | null }
  /**
   * The line of a decision finished playing (`at` = end of playback), was cut off by the candidate
   * ('interrupted'), or was never played ('dropped'): an unprompted line whose quiet never came, or
   * a reply still waiting when the candidate's next turn closed. `line` is the text actually spoken.
   */
  | { kind: 'spoken'; at: number; move: InterviewerMove; line: string; outcome: 'played' | 'interrupted' | 'dropped' }
  /**
   * The candidate holds the floor (`open: true`: a turn opened) or released it (`open: false`: no
   * turn is open and no closed turn is still in the pipeline). While the floor is open the policy
   * makes no unprompted move; a 'turn' event is never blocked by it.
   */
  | { kind: 'floor'; at: number; open: boolean }
  /**
   * The answer to a Decision.act request (effect 'act'). `askedAt` is the `at` of the event that
   * asked; `act` is null when the model did not answer (after one retry).
   */
  | { kind: 'acted'; at: number; askedAt: number; reason: LeadActReason; act: InterviewerAct | null; latencyMs: number | null };

/** Why the interviewer model is asked outside a candidate turn. */
export type LeadActReason = 'judged' | 'silence';

/**
 * Work the controller must do for a decision:
 * - judge: run the hidden tests silently, save a code version, then dispatch 'judged'.
 * - review: send code + problem to the cloud (only after all tests pass) to label the version.
 * - act: ask the interviewer model about `Decision.act`, then dispatch 'acted'.
 * - finish: end the session and build the report.
 */
export type PolicyEffect = 'judge' | 'review' | 'act' | 'finish';

export interface Decision {
  move: InterviewerMove;
  /** Where `say` came from: 'brain' = the interviewer model's words; 'bank' = a fixed line (opening, time). Absent = 'bank'. */
  words?: 'bank' | 'brain';
  /**
   * True for a line nobody asked for right now (a time warning, a check-in after a long silence).
   * The controller speaks it only when no turn is open and the candidate has been quiet for
   * `routing.floor.unpromptedQuietMs`; if a turn opens first, or `routing.floor.unpromptedGiveUpMs`
   * passes, it drops the line and dispatches 'spoken' with outcome 'dropped'. Absent = false.
   */
  unprompted?: boolean;
  /** The English line to speak. null when silent. */
  say: string | null;
  effects: PolicyEffect[];
  /** Checklist items newly covered or updated by this event. */
  checks: { item: CheckItem; state: CheckState }[];
  /** Label for the candidate's transcript line that caused this ('approach · optimal', 'thinking aloud'). */
  tag: string | null;
  /** System line for the transcript ("I'm done · hidden tests ran silently in your browser"). */
  note: string | null;
  /** Set on move 'hint': the rung just used (1–5). */
  hintLevel: number | null;
  /** With effect 'act': what the model is told instead of a candidate turn. */
  act?: { reason: LeadActReason; note: string } | null;
}

export interface PolicyView {
  checklist: Checklist;
  phase: InterviewPhase;
  pending: PendingAsk | null;
  /** Highest hint rung used so far (0 = none). */
  hintLevel: number;
  /** Latest approach the candidate committed to. */
  approach: ApproachMatch | null;
  /** Indexes of follow-ups already asked. */
  followUpsAsked: number[];
  ended: boolean;
  /** The last judged result, kept until a newer version is judged. The model's facts read it. */
  lastJudge: { version: number; at: number; summary: JudgeSummary } | null;
}

export interface PolicyInit {
  problem: Problem;
  style: InterviewerStyle;
  config: InterviewerConfig;
}

/**
 * Deterministic and synchronous: no timers, no I/O, no randomness, no Date. Time only enters
 * through event.at. The same event sequence always yields the same decisions.
 * src/session/lead/policy.ts exports `createLeadPolicy(init: PolicyInit): Policy`.
 */
export interface Policy {
  dispatch(event: PolicyEvent): Decision;
  view(): PolicyView;
}

/** Language of a heard turn. 'zh' / 'mixed': the candidate spoke Mandarin (the text keeps it as said). */
export type TurnLang = 'en' | 'zh' | 'mixed';

/** One closed candidate turn, as the controller hands it to the policy. */
export interface CandidateTurn {
  /** Id of the turn's transcript line. */
  id: string;
  /** What the model reads: the heard text. For lang 'zh' / 'mixed' the English meaning. Typed turns: what was typed. */
  text: string;
  /** The words the live captions showed, joined with spaces; equals `text` for typed turns. */
  draft: string;
  typed: boolean;
  lang: TurnLang;
  /** How the turn closed: silence, 'ask' (Ask button / Ctrl+Enter), 'typed' (the test API), 'cap' (45 s hard cap). */
  closedBy: 'silence' | 'ask' | 'typed' | 'cap';
  /** Seconds since the start: the turn's first voiced moment (typed: when sent). */
  startedAt: number;
}
