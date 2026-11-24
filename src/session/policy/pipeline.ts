// The "I'm done" pipeline (SPEC 4.4). The hidden tests run silently; then the interviewer takes the
// first step that still applies and skips whatever the checklist already covers, so nothing is
// asked twice:
// (What counts as a new "I'm done" is decided in done.ts.)
//   0. the tests could not be run     → say nothing; the next "I'm done" judges again
//   1. the code does not load        → ask them to check it
//   2. not traced or run             → "Can you walk me through it with an example?"
//   3. a test fails                  → a question about the shortest failing input, never "wrong"
//   4. correct but too slow          → "Can you do better?"
//   5. all pass                      → cloud review; ask only the missing part of the complexity
//   6. complexity + review in hand   → challenge / push / follow-up / self-assessment, by time left
// `advance` is re-entered whenever something it was waiting for arrives (an answer, the review, a
// timeout), so every step reads state instead of assuming how it got there.

import type { CodeReview, CrashInfo, JudgeSummary } from '@/contracts';
import { compareBigO } from '@/shared/bigO';
import {
  askComplexityLine, askFailingInputLine, askOtherCasesLine, askWalkthroughCodeLine, doesNotRunLine,
  followUpOpener, pointAtBugAgainLine, pointAtBugLine, pushNotOptimalAgainLine, pushNotOptimalLine, pushSlowLine,
  pushStillSlowLine, someInputFailsLine, speakable, stillDoesNotRunLine, stillFailingLine,
} from '../lines';
import { claimsConfirmed, maybeChallenge } from './approach';
import { commitApproach, recordEdges, recordHiddenTests, recordVerify, uncoveredEdges } from './checks';
import {
  DIMS, JUDGE_WAIT_SEC, PUSH_AFTER_DONE_MAX, REVIEW_WAIT_SEC, STALL_AFTER_REPLY_SEC, STALL_SEC, findApproach,
  heardAfter, markActivity, owe, quietFor, setPending, timeAllows,
} from './state';
import type { State } from './state';
import { ask, effect, isFresh, say, spoke } from './turn';
import type { Turn } from './turn';
import { followUpOrWrap } from './wrap';
import { askAboutCrash, progressOf } from './crash';
import { failLineV3 } from './crashLines';
import { LET_GO_LEAD_IN } from './talkLines';

/** Why `advance` is running: it only changes how the next line opens. */
export type Trigger = 'judged' | 'reviewed' | 'answer' | 'timeout' | 'stall';

/** The judge is no longer awaited and gave nothing to talk about: back to where they were. */
function judgeLost(s: State): void {
  s.judge.waitingSince = null;
  s.judge.result = null;
  if (s.phase === 'afterDone') s.phase = s.judge.phaseAtDone;
}

/**
 * The hidden tests finished for code version `version`. A null result means they could not be run
 * at all (the runner failed, not the code): nothing is said about the code, no item is touched,
 * and the next "I'm done" judges again.
 */
export function onJudged(s: State, t: Turn, version: number, raw: JudgeSummary | null): void {
  if (s.judge.waitingSince === null) return;
  // The controller numbers the versions; a number that is not one continues our own count.
  s.judge.version = Number.isInteger(version) && version > 0 ? version : s.judge.version + 1;
  if (!raw || typeof raw !== 'object') {
    judgeLost(s);
    return;
  }
  const result = cleanJudge(raw);
  // v0.3: the last result is kept for the brief and the crash-aware ladder until a newer one comes.
  s.v3.prevPassed = s.v3.lastJudge ? s.v3.lastJudge.summary.passed : null;
  s.v3.lastJudge = { version: s.judge.version, at: t.at, summary: result };
  s.v3.reask = null;
  s.judge.waitingSince = null;
  s.judge.prevJudgedAt = s.judge.judgedAt;
  s.judge.judgedAt = t.at;
  s.judge.results += 1;
  s.judge.pushedThisVersion = false;
  const passes = result.error === null && result.allPassed;
  if (passes) {
    // Only passing every hidden test covers the item; a failed attempt leaves the checklist alone.
    recordHiddenTests(s, t, result);
    s.judge.failKey = null;
    s.judge.failCount = 0;
  } else if (result.error === null && result.shortestFail?.edgeId) {
    // Found by the test, not by the candidate: the checklist says so.
    recordEdges(s, t, [result.shortestFail.edgeId], 'hiddenTest');
  }
  // Time ran out or End was pressed while the tests ran: the result is kept for the report only.
  if (s.phase !== 'afterDone') return;
  s.judge.result = result;
  advance(s, t, 'judged');
}

/** The cloud review of code version `version` came back (null: skipped, offline or failed). */
export function onReviewed(s: State, t: Turn, version: number, raw: CodeReview | null): void {
  // A review of an older version says nothing about the code in hand; neither does one nobody asked for.
  const wanted = s.judge.version > 0 && s.review.requestedForVersion === s.judge.version && version === s.judge.version;
  if (!wanted || s.review.value) return;
  const review = cleanReview(raw);
  s.review.settled = true;
  s.review.wantedSince = null;
  s.review.value = review;
  if (review) {
    const known = findApproach(s, review.approachId);
    // The code is the evidence for which approach they ended up with, whatever was said earlier.
    if (known) {
      commitApproach(s, t, { id: known.id, quality: known.tier }, {
        cover: false, actual: { time: review.time, space: review.space },
      });
    }
  }
  advance(s, t, 'reviewed');
}

/** Run pressed. Running the examples is a way of verifying, like tracing by hand. */
export function onRun(s: State, t: Turn): void {
  markActivity(s, t.at);
  if (s.pending === 'checkIn') setPending(s, null, t.at);
  // During a follow-up or the wrap-up a run is about something else than the solution we judged.
  if (s.phase === 'followUp' || s.phase === 'wrapUp') return;
  const asked = s.pending === 'walkthrough' && s.phase === 'afterDone';
  recordVerify(s, t, asked ? 'ran the examples when asked' : 'ran the examples', asked ? 'interviewer' : 'candidate');
  if (!asked) return;
  setPending(s, null, t.at);
  advance(s, t, 'answer');
}

/** Waiting rules after "I'm done": a lost judge, a late review, a question nobody answered. */
export function pipelineTick(s: State, t: Turn): void {
  if (s.judge.waitingSince !== null && t.at - s.judge.waitingSince >= JUDGE_WAIT_SEC) {
    judgeLost(s);
    return;
  }
  if (s.phase !== 'afterDone' || !s.judge.result) return;
  if (s.review.wantedSince !== null && !s.review.settled && t.at - s.review.wantedSince >= REVIEW_WAIT_SEC) {
    // Offline, slow or failed: go on without the review rather than leave the candidate waiting.
    s.review.settled = true;
    s.review.wantedSince = null;
    advance(s, t, 'timeout');
    return;
  }
  if (s.pending === null) {
    advance(s, t, 'timeout');
    return;
  }
  // An unanswered question must not hang the interview. If they did say something since (an answer
  // we could not use), move on sooner.
  const replied = heardAfter(s.lastTalkAt, s.pendingAt);
  if (quietFor(s, t.at) >= (replied ? STALL_AFTER_REPLY_SEC : STALL_SEC)) {
    setPending(s, null, t.at);
    advance(s, t, 'stall');
  }
}

export function advance(s: State, t: Turn, trigger: Trigger): void {
  const r = s.judge.result;
  if (!r || s.phase !== 'afterDone' || spoke(t) || s.pending === 'walkthrough') return;

  if (r.error !== null) {
    sayDoesNotRun(s, t, r.error);
    return;
  }
  // A failing test with some verification on record goes straight to the failing input: that
  // question is the walkthrough, aimed. Only a candidate who never checked anything gets the
  // open request first, and the chance to find the bug with their own example.
  if (!s.verifiedSinceEdit && !s.judge.walkAsked && (r.allPassed || !s.checklist.verify)) {
    s.judge.walkAsked = true;
    ask(s, t, 'askWalkthrough', askWalkthroughCodeLine(), 'walkthrough');
    return;
  }
  if (!r.allPassed) {
    askAboutFailure(s, t, r);
    return;
  }
  if (r.tooSlow && canPush(s, t.at)) {
    const line = s.judge.pushes === 0
      ? pushSlowLine(s.problem.hidden.largeInputSpoken ?? '')
      : pushStillSlowLine(nudgeFor(s, null));
    if (push(s, t, line)) return;
  }

  requestReview(s, t);
  // One question at a time: while an answer is awaited, nothing else is asked.
  if (s.pending !== null) return;
  const missing = DIMS.filter((dim) => s.claims[dim] === null && !s.askedAfterDone[dim]);
  if (missing.length > 0) {
    for (const dim of missing) {
      s.askedAfterDone[dim] = true;
      owe(s, dim, t.at);
    }
    const part = missing.length === 2 ? 'both' : (missing[0] ?? 'time');
    const pending = part === 'both' ? 'complexity' : part === 'time' ? 'timeComplexity' : 'spaceComplexity';
    ask(s, t, 'askComplexity', askComplexityLine(part, true), pending);
    return;
  }
  if (!s.review.settled) return;

  if (maybeChallenge(s, t)) return;
  if (pushAfterReview(s, t)) return;
  if (askOtherCases(s, t)) return;
  followUpOrWrap(s, t, leadIn(s, trigger));
}

// ---- Steps ----

function endPipeline(s: State, phase: 'coding' | 'discussing'): void {
  s.judge.result = null;
  s.review.wantedSince = null;
  s.phase = phase;
}

/** How many times in a row this same failure has come back. */
function sameFailure(s: State, key: string): number {
  s.judge.failCount = s.judge.failKey === key ? s.judge.failCount + 1 : 1;
  s.judge.failKey = key;
  s.judge.everFailed = true;
  return s.judge.failCount;
}

/** The last line of a Python traceback is the message itself. */
function lastLine(text: string): string {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';
}

/**
 * Picks the line for the n-th time in a row the same failure came back: up the ladder one step at a
 * time, then back and forth between the last two. A step that would repeat the interviewer's last
 * line word for word is skipped (it can happen when a different result came in between).
 */
export function ladderStep(s: State, ladder: readonly string[], n: number): number {
  const at = (k: number): number => {
    if (k < ladder.length) return k;
    return ladder.length - 2 + ((k - ladder.length) % 2);
  };
  const index = at(n - 1);
  return isFresh(s, ladder[index] ?? '') ? index : at(n);
}

function sayDoesNotRun(s: State, t: Turn, error: string): void {
  const n = sameFailure(s, 'error');
  // Collaborative interviewers say where; strict ones do too once the same error comes back.
  const message = speakable(lastLine(error), 160);
  const ladder = [
    doesNotRunLine(s.cfg.strict ? null : message), stillDoesNotRunLine(message, 0), stillDoesNotRunLine(message, 1),
  ];
  endPipeline(s, 'coding');
  setPending(s, null, t.at);
  say(s, t, 'pointAtBug', ladder[ladderStep(s, ladder, n)] ?? doesNotRunLine(null), 'none');
}

function askAboutFailure(s: State, t: Turn, r: JudgeSummary): void {
  const input = speakable(r.shortestFail?.input, 80);
  const expected = speakable(r.shortestFail?.expected, 60);
  const got = speakable(r.shortestFail?.got, 60);
  const n = sameFailure(s, input ? `fail:${input}` : 'fail');
  s.judge.failInput = input;
  // Asking about one input is a walkthrough request too; no second, general one afterwards.
  s.judge.walkAsked = true;
  endPipeline(s, 'coding');
  s.v3.failAnswers = 0;
  if (input && askAboutCrash(s, t, r, input, n)) return;
  if (!input || !expected) {
    const ladder = [someInputFailsLine(false), someInputFailsLine(true)];
    ask(s, t, 'pointAtBug', ladder[ladderStep(s, ladder, n)] ?? someInputFailsLine(false), 'failingInput', 'none');
    return;
  }
  const direct = [pointAtBugLine(input, expected), pointAtBugAgainLine(input, expected, got), stillFailingLine(input)];
  // Strict starts one step gentler: the input only, and the candidate finds the rest. With little
  // time left everyone is direct.
  const gentle = s.cfg.strict && timeAllows(s, t.at);
  const ladder = gentle ? [askFailingInputLine(input), ...direct] : direct;
  const line = ladder[ladderStep(s, ladder, n)] ?? pointAtBugLine(input, expected);
  const move = line === askFailingInputLine(input) ? 'askFailingInput' : 'pointAtBug';
  if (s.v3.on) {
    ask(s, t, move, failLineV3(line, input, expected, progressOf(s, r, n)), 'failingInput', 'none');
    return;
  }
  ask(s, t, move, line, 'failingInput', 'none');
}

function canPush(s: State, at: number): boolean {
  return timeAllows(s, at) && s.judge.pushes < PUSH_AFTER_DONE_MAX && !s.judge.pushedThisVersion;
}

function push(s: State, t: Turn, line: string): boolean {
  if (!isFresh(s, line)) return false;
  s.judge.pushes += 1;
  s.judge.pushedThisVersion = true;
  // Back to discussing: an idea they describe now gets an answer, not silence.
  endPipeline(s, 'discussing');
  ask(s, t, 'pushOptimize', line, 'optimize');
  return true;
}

/** The sentence that names the wasted work, from the notes of the approach they are on. */
function nudgeFor(s: State, reviewedId: string | null): string | null {
  const approach = findApproach(s, reviewedId) ?? findApproach(s, s.approach?.id);
  if (!approach || approach.tier === 'optimal') return null;
  return speakable(approach.nudge);
}

function pushAfterReview(s: State, t: Turn): boolean {
  if (!canPush(s, t.at)) return false;
  const review = s.review.value;
  // Without a review (offline), only a label the candidate gave for this very version counts. A
  // "brute force" label is not believed here: the large test just ran fast.
  const labelIsCurrent = s.judge.results <= 1 || s.approachAt > s.judge.prevJudgedAt;
  const notOptimal = review ? !review.optimal : s.approach?.quality === 'better' && labelIsCurrent;
  if (!notOptimal) return false;
  const best = s.problem.hidden.approaches.find((a) => a.tier === 'optimal');
  let resource: 'time' | 'space' | null = null;
  if (review && best) {
    if ((compareBigO(review.time, best.time) ?? 0) > 0) resource = 'time';
    else if ((compareBigO(review.space, best.space) ?? 0) > 0) resource = 'space';
  }
  const line = s.judge.pushes === 0
    ? pushNotOptimalLine(resource, nudgeFor(s, review?.approachId ?? null))
    : pushNotOptimalAgainLine(resource);
  return push(s, t, line);
}

/** Collaborative only: strict interviewers leave missed cases for the report. */
function askOtherCases(s: State, t: Turn): boolean {
  if (s.cfg.strict || s.judge.otherCasesAsked || !timeAllows(s, t.at) || uncoveredEdges(s).length === 0) return false;
  s.judge.otherCasesAsked = true;
  ask(s, t, 'askOtherCases', askOtherCasesLine(), 'otherCases');
  return true;
}

function requestReview(s: State, t: Turn): void {
  if (s.review.requestedForVersion === s.judge.version) return;
  s.review.requestedForVersion = s.judge.version;
  s.review.wantedSince = t.at;
  s.review.settled = false;
  s.review.value = null;
  effect(t, 'review');
}

function leadIn(s: State, trigger: Trigger): string {
  // The complexity question was just let go uncovered (decision 7): no praise for an answer nobody gave.
  const letGo = s.v3.complexityLetGo;
  if (letGo !== null) {
    s.v3.complexityLetGo = null;
    return letGo === 'unsaid' ? LET_GO_LEAD_IN : followUpOpener('neutral');
  }
  if (trigger === 'answer') return followUpOpener(claimsConfirmed(s) ? 'confirmed' : 'neutral');
  if (trigger === 'stall') return followUpOpener('neutral');
  // The review's one sentence of praise, when it has one that can be said.
  return speakable(s.review.value?.praise, 120) ?? followUpOpener('pleased');
}

/**
 * The summary crosses a module boundary. One thing must hold whatever arrives: code only counts as
 * passing (and so may go to the cloud review) when every test passed and nothing crashed.
 */
function cleanJudge(raw: JudgeSummary): JudgeSummary {
  const count = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0);
  const text = (v: unknown): string => (typeof v === 'string' ? v : '');
  const error = typeof raw.error === 'string' ? raw.error : null;
  const allPassed = raw.allPassed === true && error === null;
  const fail = raw.shortestFail;
  return {
    passed: count(raw.passed),
    total: count(raw.total),
    allPassed,
    tooSlow: raw.tooSlow === true,
    error,
    shortestFail: !allPassed && fail && typeof fail === 'object'
      ? {
        input: text(fail.input), expected: text(fail.expected), got: text(fail.got),
        edgeId: typeof fail.edgeId === 'string' ? fail.edgeId : null,
        ...(fail.crash === undefined ? {} : { crash: cleanCrash(fail.crash) }),
      }
      : null,
    ...(typeof raw.crashed === 'number' && Number.isFinite(raw.crashed) ? { crashed: raw.crashed } : {}),
  };
}

function cleanCrash(raw: unknown): CrashInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<CrashInfo>;
  if (typeof c.type !== 'string' || c.type.trim() === '') return null;
  const line = typeof c.line === 'number' && Number.isInteger(c.line) && c.line > 0 ? c.line : null;
  return {
    type: c.type.trim().slice(0, 60),
    message: typeof c.message === 'string' ? c.message.slice(0, 200) : '',
    line,
    lineText: line !== null && typeof c.lineText === 'string' ? c.lineText.trim().slice(0, 120) : null,
  };
}

/** The review is model output: keep it only when it has the shape the contract promises. */
function cleanReview(raw: CodeReview | null): CodeReview | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.time !== 'string' || typeof raw.space !== 'string' || typeof raw.optimal !== 'boolean') return null;
  return {
    time: raw.time,
    space: raw.space,
    optimal: raw.optimal,
    approachId: typeof raw.approachId === 'string' ? raw.approachId : null,
    quality: Array.isArray(raw.quality) ? raw.quality.filter((q) => typeof q === 'string') : [],
    praise: typeof raw.praise === 'string' ? raw.praise : '',
  };
}
