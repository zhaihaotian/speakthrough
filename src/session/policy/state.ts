// The interviewer's memory: everything the policy needs to decide the next move. One mutable
// object per interview, private to src/session/policy. Nothing in here is AI output except what the
// controller passed in through events.

import { CHECK_ITEMS } from '@/contracts';
import type {
  Approach, ApproachMatch, Checklist, CodeReview, InterviewPhase, InterviewerMove, JudgeSummary,
  PendingAsk, PolicyInit, PolicyView, Problem, ProblemNotes,
} from '@/contracts';
import { checkpoints, secondsLeft } from '../clock';
import { createV3 } from './v3state';
import type { V3State } from './v3state';

/** At most this many follow-ups per interview (brief: "fewer than 2 were asked"). */
export const FOLLOW_UP_MAX = 2;
/** Pause between "that's enough" and the next follow-up or the self-assessment. */
export const AFTER_ACK_SEC = 4;
/** How long the pipeline waits for the cloud review before going on without it. */
export const REVIEW_WAIT_SEC = 8;
/** "Any questions for me?" with no reply for this long ends the session. */
export const QUESTIONS_WAIT_SEC = 20;
/** The spoken answer to a wrap-up question needs time before the silence counts. */
export const ANSWER_GRACE_SEC = 8;
/** "How do you think it went?" with no reply for this long moves on to the last question. */
export const SELF_ASSESS_WAIT_SEC = 45;
/** Under about five minutes there is no time for a follow-up: go straight to the self-assessment. */
export const WRAP_SOON_SEC = 300;
/** A judge that has not reported back after this long is treated as lost, so "I'm done" works again. */
export const JUDGE_WAIT_SEC = 90;
/** After "I'm done", an unanswered question is dropped after this long so the interview cannot hang. */
export const STALL_SEC = 60;
/** ...or this long after the candidate last spoke, when they did reply but not in a way we could use. */
export const STALL_AFTER_REPLY_SEC = 20;
/** Edits reported this soon after "I'm done" are the tail of the code that was submitted. */
export const DONE_SETTLE_SEC = 3;
/**
 * A reply has to come after the question. Words the candidate finished saying (the utterance's
 * `heardAt`) less than this long after a question was decided were said before it could be heard,
 * so they answer nothing and earn no "when asked".
 */
export const MIN_REPLY_SEC = 1;
/** In the wrap-up a stray sentence would end the interview, so a reply needs a clearer gap... */
export const WRAP_REPLY_SEC = 3;
/** ...and a pause since the candidate's own previous sentence, or it is the same turn going on. */
export const SAME_TURN_SEC = 4;
export const PUSH_BEFORE_CODING_MAX = 2;
export const PUSH_AFTER_DONE_MAX = 2;
/**
 * A follow-up answer the classifier took for thinking aloud must not leave the interview waiting:
 * this many words about it, then silence for STALL_AFTER_REPLY_SEC, counts as having discussed it.
 */
export const FOLLOW_UP_TALK_WORDS = 20;

export type Dim = 'time' | 'space';
export const DIMS: readonly Dim[] = ['time', 'space'];

export interface Claim {
  /** Canonical big-O as the candidate stated it. */
  value: string;
  by: 'candidate' | 'interviewer';
}

export interface CodeSize {
  lines: number;
  chars: number;
}

export type EdgeHow = 'asked' | 'raised' | 'coding' | 'whenAsked' | 'hiddenTest';

export interface Settings {
  totalSec: number | null;
  stuckAfterSec: number;
  maxHintLevel: number;
  scopeCutAt: number | null;
  warnAt: number | null;
  strict: boolean;
  starterLines: number;
  starterChars: number;
}

export interface State {
  readonly problem: Problem;
  readonly cfg: Settings;

  /** Latest event time seen; event times are clamped so they never run backwards. */
  now: number;
  started: boolean;
  ended: boolean;
  phase: InterviewPhase;
  pending: PendingAsk | null;
  pendingAt: number;
  /**
   * When the pending question reacts to something the candidate said: that utterance's heard time.
   * null when a click or the clock raised it (End, a check-in, a time warning). Only a question
   * that reacts to their own words can be "continued" by their next sentence.
   */
  pendingFor: number | null;
  /** Heard time of the utterance being handled right now; null between utterances. */
  handlingHeard: number | null;
  /**
   * Wave 12: set by the engine while it handles an event of a session whose turns come with
   * `rulesMaySpeak: false` (hybrid), and removed afterwards (it is never part of the stored state).
   * The hybrid-only rules of wave 12 (the wrap-up's idle end, a check question on a follow-up) read it.
   */
  hybridNow?: boolean;
  checklist: Checklist;

  // The interviewer's own last line, to avoid asking the same thing twice in a row.
  lastSay: string | null;
  lastMove: InterviewerMove | null;
  lastLineAt: number;

  // Candidate activity.
  lastActivityAt: number;
  /** When the candidate finished the last utterance that could be a reply (not a question, a replay request or English help). */
  lastTalkAt: number;
  /** When the candidate last finished saying anything (the utterance's `heardAt`). */
  lastSpokeAt: number;
  stuck: { checkedIn: boolean; hinted: boolean; counted: number };

  // Approach.
  approach: ApproachMatch | null;
  approachAt: number;
  approachPath: string[];
  approachBy: 'candidate' | 'interviewer';
  /** Any approach talk at all, including one we could not follow. */
  discussed: boolean;
  /** True until code is written: a complexity claim can be checked against the stated approach. */
  approachFresh: boolean;
  approachAsked: boolean;
  approachAskedAt: number;
  ideaWalkAsked: boolean;
  pushedFor: string[];
  pushesBeforeCoding: number;
  goAheadFor: string[];
  /** What is waiting for the candidate's complexity answer before coding. */
  gate: 'goAhead' | 'push' | null;
  complexityAskedBeforeCoding: boolean;

  // Complexity, tracked per dimension.
  claims: Record<Dim, Claim | null>;
  /** Asked for (or questioned) and not stated since: a statement made after that counts as prompted. */
  owed: Record<Dim, boolean>;
  owedAt: Record<Dim, number>;
  askedAfterDone: Record<Dim, boolean>;
  challenged: string[];

  edges: { id: string; how: EdgeHow }[];

  verifyNotes: string[];
  verifiedUnprompted: boolean;
  verifiedSinceEdit: boolean;
  /** Size of the code when it was last traced or run, to tell a real edit from a typo fix. */
  sizeAtVerify: CodeSize | null;

  everEdited: boolean;
  codedSubstantially: boolean;
  lastEditAt: number;
  codeSize: CodeSize | null;

  hintLevel: number;
  hintsExhaustedSaid: boolean;
  clarifyCount: number;

  judge: {
    /** When the 'judge' effect went out; null when no result is awaited. */
    waitingSince: number | null;
    doneAt: number;
    /** When the candidate said (or clicked) the "I'm done" that started the last judge. */
    doneHeardAt: number;
    /** Where the interview was when "I'm done" came, to go back to if the tests cannot be run. */
    phaseAtDone: 'discussing' | 'coding';
    /** The code version last judged, as the controller numbers them (0 = none yet). */
    version: number;
    /** How many results came back (a run that failed to start is not one). */
    results: number;
    judgedAt: number;
    prevJudgedAt: number;
    /** The result the pipeline is still working through; null once it reached an end. */
    result: JudgeSummary | null;
    sizeAtDone: CodeSize | null;
    failKey: string | null;
    failCount: number;
    /** Display label of the input last asked about, for "traced "abba" when asked". */
    failInput: string | null;
    everFailed: boolean;
    /** A walkthrough (general or for one failing input) was already asked after "I'm done". */
    walkAsked: boolean;
    pushes: number;
    pushedThisVersion: boolean;
    otherCasesAsked: boolean;
  };

  review: {
    wantedSince: number | null;
    requestedForVersion: number;
    settled: boolean;
    value: CodeReview | null;
  };

  followUps: {
    asked: number[];
    /** Follow-up decisions made, whether or not the controller reported which one it picked. */
    offered: number;
    current: number | null;
    /** A follow-up was handed to the controller, which has not yet reported it as spoken. */
    awaitingAsk: boolean;
    /** Words said about the current follow-up that were not taken as its answer (thinking aloud). */
    talked: number;
    discussed: string[];
    nextAt: number | null;
    /**
     * Fourth replay of wave 12: when the next follow-up was first offered and has not been asked
     * since (its line waits for the floor, or was dropped). Absent on older states.
     */
    dueAt?: number | null;
  };

  time: { scopeCutDone: boolean; warnDone: boolean; halfDone: boolean; verbalOnly: boolean };
  endPressed: boolean;
  /** v0.3: the supervisor's memory (floor, playback, last judge, cooldowns). */
  v3: V3State;
}

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * The notes of a pasted or generated problem were written by a model. The contract says every list
 * is there; one that is not is empty here, so a gap in the notes cannot crash the interview.
 * (Follow-up indexes are shared with the controller, so the lists themselves are never reordered.)
 */
function withNotes(problem: Problem): Problem {
  const hidden: Partial<ProblemNotes> = problem.hidden && typeof problem.hidden === 'object' ? problem.hidden : {};
  const list = <T>(value: T[] | undefined): T[] => (Array.isArray(value) ? value : []);
  return {
    ...problem,
    hidden: {
      ...hidden,
      approaches: list(hidden.approaches),
      edgeCases: list(hidden.edgeCases),
      followUps: list(hidden.followUps),
      tests: list(hidden.tests),
    } as ProblemNotes,
  };
}

export function createState(init: PolicyInit): State {
  const { style, config } = init;
  const problem = withNotes(init.problem);
  const totalSec = config.totalSec !== null && Number.isFinite(config.totalSec) && config.totalSec > 0
    ? config.totalSec : null;
  // The config can come from Remote Config, so nothing in it is trusted to have the right shape.
  const marks = checkpoints(Array.isArray(config.warnAtSecLeft) ? config.warnAtSecLeft : [], totalSec);
  const starter = typeof problem.starterCode === 'string' ? problem.starterCode : '';
  return {
    problem,
    cfg: {
      totalSec,
      stuckAfterSec: Math.max(10, finite(config.stuckAfterSec, 90)),
      maxHintLevel: Math.min(5, Math.max(0, Math.floor(finite(config.maxHintLevel, 5)))),
      scopeCutAt: marks.scopeCutAt,
      warnAt: marks.warnAt,
      strict: style.strictness === 'strict',
      // The controller counts non-blank lines; so does the baseline.
      starterLines: starter.split('\n').filter((line) => line.trim() !== '').length,
      starterChars: starter.length,
    },
    now: 0,
    started: false,
    ended: false,
    phase: 'opening',
    pending: null,
    pendingAt: 0,
    pendingFor: null,
    handlingHeard: null,
    checklist: { hintsUsed: 0, stuckSec: 0 },
    lastSay: null,
    lastMove: null,
    lastLineAt: 0,
    lastActivityAt: 0,
    lastTalkAt: 0,
    lastSpokeAt: Number.NEGATIVE_INFINITY,
    stuck: { checkedIn: false, hinted: false, counted: 0 },
    approach: null,
    approachAt: 0,
    approachPath: [],
    approachBy: 'candidate',
    discussed: false,
    approachFresh: false,
    approachAsked: false,
    approachAskedAt: 0,
    ideaWalkAsked: false,
    pushedFor: [],
    pushesBeforeCoding: 0,
    goAheadFor: [],
    gate: null,
    complexityAskedBeforeCoding: false,
    claims: { time: null, space: null },
    owed: { time: false, space: false },
    owedAt: { time: 0, space: 0 },
    askedAfterDone: { time: false, space: false },
    challenged: [],
    edges: [],
    verifyNotes: [],
    verifiedUnprompted: false,
    verifiedSinceEdit: false,
    sizeAtVerify: null,
    everEdited: false,
    codedSubstantially: false,
    lastEditAt: 0,
    codeSize: null,
    hintLevel: 0,
    hintsExhaustedSaid: false,
    clarifyCount: 0,
    judge: {
      waitingSince: null, doneAt: 0, doneHeardAt: 0, phaseAtDone: 'coding', version: 0, results: 0, judgedAt: 0, prevJudgedAt: 0,
      result: null, sizeAtDone: null,
      failKey: null, failCount: 0, failInput: null, everFailed: false, walkAsked: false, pushes: 0,
      pushedThisVersion: false, otherCasesAsked: false,
    },
    review: { wantedSince: null, requestedForVersion: 0, settled: false, value: null },
    followUps: { asked: [], offered: 0, current: null, awaitingAsk: false, talked: 0, discussed: [], nextAt: null, dueAt: null },
    time: { scopeCutDone: false, warnDone: false, halfDone: false, verbalOnly: false },
    endPressed: false,
    v3: createV3(),
  };
}

export function left(s: State, at: number): number | null {
  return secondsLeft(s.cfg.totalSec, at);
}

/** Enough time to ask for a rewrite or a coded follow-up: above the warning checkpoint. */
export function timeAllows(s: State, at: number): boolean {
  const remaining = left(s, at);
  if (remaining === null) return true;
  return remaining > (s.cfg.warnAt ?? WRAP_SOON_SEC);
}

/** Below the first checkpoint a simpler approach is accepted instead of pushed on. */
export function belowScopeCut(s: State, at: number): boolean {
  const remaining = left(s, at);
  return remaining !== null && s.cfg.scopeCutAt !== null && remaining <= s.cfg.scopeCutAt;
}

export function findApproach(s: State, id: string | null | undefined): Approach | null {
  if (!id) return null;
  return s.problem.hidden.approaches.find((a) => a.id === id) ?? null;
}

/** Identity of an approach for "once per approach" rules; unknown ones are told apart by quality. */
export function approachKey(match: ApproachMatch): string {
  return match.id ?? `?${match.quality}`;
}

export function isComplexityAsk(pending: PendingAsk | null): boolean {
  return pending === 'complexity' || pending === 'timeComplexity' || pending === 'spaceComplexity';
}

export function setPending(s: State, pending: PendingAsk | null, at: number): void {
  s.pending = pending;
  s.pendingAt = at;
  s.pendingFor = pending === null ? null : s.handlingHeard;
  // v0.3: a new question counts from the end of its playback, which the controller reports later.
  s.v3.pendingSeq += 1;
  s.v3.pendingPlayedAt = null;
  s.v3.pendingLine = pending === null ? null : s.lastSay;
  if (pending !== 'failingInput') s.v3.failAnswers = 0;
  // Wave 12, P5: the wrap-up's steps asked so far (by layer 1 or by the model's words).
  if ((pending === 'selfAssess' || pending === 'questions') && !(s.v3.wrapAsked ?? []).includes(pending)) {
    s.v3.wrapAsked = [...(s.v3.wrapAsked ?? []), pending];
  }
}

/** Marks a complexity dimension as asked for: what they state from now on is "when asked". */
export function owe(s: State, dim: Dim, at: number): void {
  s.owed[dim] = true;
  s.owedAt[dim] = at;
}

/** True when something heard at `heard` can be a reaction to something the interviewer decided at `askedAt`. */
export function heardAfter(heard: number, askedAt: number): boolean {
  return heard - askedAt >= MIN_REPLY_SEC;
}

/** Any sign of life from the candidate ends a stuck episode. */
export function markActivity(s: State, at: number): void {
  s.lastActivityAt = at;
  s.stuck = { checkedIn: false, hinted: false, counted: 0 };
}

/**
 * All the policy sees of the code is its size, so "a real edit" is a different line count or a
 * change of twenty characters or more since `base`. No base at all means no code was there.
 */
export function isRealEdit(base: CodeSize | null, lines: number, chars: number): boolean {
  return !base || lines !== base.lines || Math.abs(chars - base.chars) >= 20;
}

/** Seconds since anyone, candidate or interviewer, last did or said something. */
export function quietFor(s: State, at: number): number {
  return at - Math.max(s.lastActivityAt, s.lastLineAt);
}

export function toView(s: State): PolicyView {
  const checklist: Checklist = { hintsUsed: s.checklist.hintsUsed, stuckSec: s.checklist.stuckSec };
  for (const key of CHECK_ITEMS) {
    const state = s.checklist[key];
    if (state) checklist[key] = { ...state };
  }
  return {
    checklist,
    phase: s.phase,
    pending: s.pending,
    hintLevel: s.hintLevel,
    approach: s.approach ? { ...s.approach } : null,
    complexity: { time: s.claims.time?.value ?? null, space: s.claims.space?.value ?? null },
    // Wave 12, P7: an edge named in the candidate's own words has no problem id.
    edgeIdsCovered: s.edges.map((e) => e.id).filter((id) => !id.startsWith('named:')),
    followUpsAsked: [...s.followUps.asked],
    verbalOnly: s.time.verbalOnly,
    ended: s.ended,
    lastJudge: s.v3.lastJudge ? structuredClone(s.v3.lastJudge) : null,
    floorOpen: s.v3.floorOpen,
  };
}
