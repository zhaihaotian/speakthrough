// What the v0.3 supervisor remembers on top of the iteration-1 state: the floor, what was really
// spoken (the 'spoken' event), the last judged result, cooldowns and the variant counters. All of
// it stays untouched on the iteration-1 path (no turn, spoken or floor event): `on` is false there.

import type { CandidateTurn, CodeFacts, InterviewerMove, JudgeSummary, PendingAsk, UtteranceInfo } from '@/contracts';
import { sameLine, sameQuestion } from './cues';

/** A decision whose line the controller may still report as played, interrupted or dropped. */
export interface SaidEntry {
  /** The canonical line; null when an effect produces it (an answer to a question). */
  line: string | null;
  move: InterviewerMove;
  /** `pendingSeq` of the question this line asked (or asked again); null when it asked nothing. */
  pendingSeq: number | null;
  /**
   * It asked again a question already played before it (a re-ask): if dropped, that question was
   * still heard once and stays open (wave 7, decision 3). Absent on entries of older states.
   */
  askedAgain?: boolean;
  /** It set the pending question (bumped `pendingSeq`), rather than ending in a question of its own. */
  setsPending?: boolean;
  /** It set the same question anew while the earlier wording had been played: if dropped, that one stands. */
  heardBefore?: { at: number; playedAt: number; line: string | null };
  /** It was the reply to a turn that required one: if dropped, the reply is still owed. */
  owedReply: boolean;
  /** The interviewer's last line before this one, to put back if it is dropped. */
  lastSayBefore: string | null;
  lastMoveBefore: InterviewerMove | null;
  /** The encourage cooldown before this line, when it started one. */
  encourageBefore: number | null | undefined;
  /** An askApproachFirst: if dropped it may come again later. */
  approachFirst: boolean;
  phaseBefore: string;
  /** A judge-pipeline question: if dropped it is asked again once the floor is free. */
  reask: { move: InterviewerMove; pending: PendingAsk } | null;
  /** What the line started (a check-in, a hint rung, a time checkpoint): undone if it is dropped. */
  started?: MarkChange[];
  /** The text of the turn this line replied to; absent for a line no turn asked for. */
  turnText?: string;
}

/** The reply to a turn, dropped because the candidate went on talking (wave 8, decision 3). */
export interface DroppedReply {
  entry: SaidEntry;
  /** The question it asked, as it stood when it was dropped. */
  pending: PendingAsk | null;
}

/** The once-only marks a line can set: a dropped line never said them, so they are undone. */
export interface Marks {
  hintLevel: number;
  hintsUsed: number;
  hintsExhaustedSaid: boolean;
  checkedIn: boolean;
  hinted: boolean;
  warnDone: boolean;
  scopeCutDone: boolean;
  halfDone: boolean;
  /** Complexity questions put before the code passed (lead decision 4: at most two). */
  complexityAsks: number;
  /** The one "go on" while the complexity question is open before the code passes was said. */
  complexityGoOn: boolean;
  /** Complexity questions put after the code passed (lead decision 7: at most two). */
  complexityAsksAfter: number;
}

export interface MarkChange {
  key: keyof Marks;
  before: number | boolean;
  after: number | boolean;
}

/** A turn read as cut off mid-sentence, kept so that it is answered if nothing follows (decision 1, wave 5). */
export interface CutOffTurn {
  turn: CandidateTurn;
  info: UtteranceInfo;
  facts: CodeFacts;
  value: string | null;
  /** When the turn closed (the 'turn' event) and when its last word was heard. */
  closedAt: number;
  heard: number;
  /** `pendingSeq` after the turn: a newer question makes the half sentence old news. */
  pendingSeq: number;
  /** An attempt at the steps (wave 8, decision 4): nothing followed, so at most a "Go on.". */
  attempt?: boolean;
}

export interface V3State {
  /** True once any v0.3 event (turn, spoken, floor) arrived. */
  on: boolean;
  floorOpen: boolean;
  /** The controller reports playback ('spoken'): pending questions count from the end of playback. */
  sawSpoken: boolean;
  /** End of playback of the line that asked the pending question; null while not yet played. */
  pendingPlayedAt: number | null;
  /** The exact words of the pending question, as spoken (or decided). */
  pendingLine: string | null;
  /** Bumped on every setPending, so a 'spoken' event can tell which question its line asked. */
  pendingSeq: number;
  /** The last line the controller reports as played or interrupted. */
  lastSpokenLine: string | null;
  /** Lines decided and not dropped, newest last (the repeat guard reads the last three). */
  recent: string[];
  said: SaidEntry[];
  lastJudge: { version: number; at: number; summary: JudgeSummary } | null;
  /** Passed count of the judged result before the last one, for "most tests pass now". */
  prevPassed: number | null;
  /** Any approach talk heard (an approach category or plan words), for askApproachFirst. */
  approachTalk: boolean;
  /** Real code arrived while the floor was open: askApproachFirst is decided on a later tick. */
  approachFirstDue: boolean;
  lastEncourageAt: number | null;
  /** A reply to a mustReply turn was dropped: the next turn must be answered. */
  owedReply: boolean;
  /** How often each kind of variant line was used: the next use takes the next variant. */
  uses: Record<string, number>;
  /** Answers given to the current failing-input question (the reply ladder). */
  failAnswers: number;
  /** A dropped judge-pipeline question, asked again on a tick with the floor free. */
  reask: { move: InterviewerMove; line: string; pending: PendingAsk } | null;
  /** Facts the brain already told the candidate (its accepted 'answer' lines). */
  told: string[];
  /** Complexity questions said before the code passed; a dropped one is taken back (Marks). */
  complexityAsks: number;
  /** The complexity question was let go until the code passes (lead decision 4). */
  complexityParked: boolean;
  /** See Marks.complexityGoOn. */
  complexityGoOn: boolean;
  /** The parking line was dropped: the candidate has not heard that the question was let go. */
  parkOwed: boolean;
  /** The line the last answerCode was about, so "this line" in the next turn means it. */
  lastCodeLine: { line: number; text: string } | null;
  /** See Marks.complexityAsksAfter. */
  complexityAsksAfter: number;
  /**
   * After the pass the complexity question was let go uncovered (decision 7): the next lead-in
   * must not praise ('unsaid': nothing told them yet; 'said': the let-go line was said).
   */
  complexityLetGo: 'unsaid' | 'said' | null;
  /** The wrap-up asked the complexity (decision 7, code never passed): why the wrap-up started, until answered. */
  wrapComplexity: 'endPressed' | 'timeUp' | 'finished' | null;
  wrapComplexityAsked: boolean;
  /** After the pass they put the complexity off ("later"): the wrap-up asks it once (review m3). */
  complexityDeferred: boolean;
  /** The last turn, when it was read as cut off and nothing has followed it yet. */
  cutOff: CutOffTurn | null;
  /**
   * An interviewer line, the brain's or layer 1's, that ended in a question while nothing else was
   * pending (wave 6 decision 3, wave 8 decision 2: a hint's question, "Which part are you unsure
   * about?"): the next non-filler turn soon after it is owed a reply. `move` is the line's move
   * (absent on older states), so the reply after a hint can ask how they would use it.
   */
  brainAsked: { line: string; at: number; playedAt: number | null; move?: InterviewerMove } | null;
  /** The last turn's reply when it was dropped and nothing was said since: a hold that follows gets it back. */
  droppedReply?: DroppedReply | null;
  /** The last lines dropped (newest last): a re-ask must not be one of them again (wave 8, decision 4). */
  dropped?: string[];
  /**
   * The last line heard that ends in a question asked something other than the pending question
   * ("Which part are you unsure about?" while the approach question is open): the next turn answers
   * that line, so it is never held as an attempt at the approach (wave 8b, verify M1).
   */
  heardOtherQuestion?: boolean;
  /** Wave 9: code versions seen (one per 'codeChanged'), to tie a passing run to the code it ran. */
  codeSeq?: number;
  /** Wave 9 decision 5: the first passing run of the current code (its code version and time). */
  runPass?: { seq: number; at: number } | null;
  /** Wave 9 decision 5: the code version whose passing run was already pointed out. */
  passSaidSeq?: number | null;
  /** Wave 9 decision 4: a hold heard on the open follow-up (its index and when the hold ended). */
  followUpHeld?: { index: number; at: number } | null;
  /** Wave 9 decision 4: the follow-up (index) that already had its check-in, and the one that had its hint. */
  followUpCheckedIn?: number | null;
  followUpHinted?: number | null;
  /**
   * Wave 12, P4 (hybrid): the model's accepted words on a follow-up ended in a question, so the
   * follow-up stays open in talk although its question was answered: no next step until that
   * question is answered or FOLLOW_UP_HOLD_SEC pass with no turn. When the question was asked.
   */
  followUpQ?: number | null;
  /** Wave 12, P5: the wrap-up steps asked so far ('selfAssess', then 'questions'). */
  wrapAsked?: ('selfAssess' | 'questions')[];
  /**
   * Wave 12 replay fix: the word stems the candidate has used in this interview (their turns, and
   * the notes' words for an approach they stated), so a hint's later rung is told from their own words.
   */
  heardStems?: string[];
}

export function createV3(): V3State {
  return {
    on: false, floorOpen: false, sawSpoken: false, pendingPlayedAt: null, pendingLine: null, pendingSeq: 0,
    lastSpokenLine: null, recent: [], said: [], lastJudge: null, prevPassed: null, approachTalk: false,
    approachFirstDue: false, lastEncourageAt: null, owedReply: false, uses: {}, failAnswers: 0, reask: null, told: [],
    complexityAsks: 0, complexityParked: false, complexityGoOn: false, parkOwed: false, lastCodeLine: null,
    complexityAsksAfter: 0, complexityLetGo: null, wrapComplexity: null, wrapComplexityAsked: false, complexityDeferred: false,
    cutOff: null, brainAsked: null, droppedReply: null, dropped: [], codeSeq: 0, runPass: null, passSaidSeq: null,
    followUpHeld: null, followUpCheckedIn: null, followUpHinted: null,
  };
}

/** Takes the next variant of a line kind: chosen by how often it was used, never by chance. */
export function variant(
  v: V3State, kind: string, options: readonly string[], avoid: readonly string[] = [], ban: readonly string[] = [],
): string {
  const n = v.uses[kind] ?? 0;
  v.uses[kind] = n + 1;
  // First a line that neither repeats a recent line or its question nor is banned; then a recent
  // one rather than a banned one.
  // A line dropped lately may have been heard in part: it counts as said (wave 8, decision 4).
  const recentAvoid = [...avoid.slice(-3), ...(v.dropped ?? [])];
  const repeats = (line: string): boolean =>
    avoid.includes(line) || recentAvoid.some((old) => sameLine(old, line) || sameQuestion(old, line));
  for (const skip of [(line: string) => repeats(line) || ban.includes(line), (line: string) => ban.includes(line)]) {
    for (let k = 0; k < options.length; k += 1) {
      const line = options[(n + k) % options.length] ?? '';
      if (!skip(line)) return line;
    }
  }
  return options[n % options.length] ?? '';
}
