// Properties that must hold for any interview, checked over many seeded pseudo-random sessions.
// The generator is reactive: it answers the policy's effects (judge, review, pickFollowUp) the way
// the session controller would, most of the time, and sometimes not at all.

import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { CHECK_ITEMS, UTTERANCE_CATEGORIES } from '@/contracts';
import type {
  ApproachMatch, CheckItem, CodeReview, Decision, InterviewerMove, JudgeSummary, PendingAsk, PolicyEvent,
  PolicyInit, PolicyView, UtteranceCategory,
} from '@/contracts';
import { createPolicy } from '../policy';
import { PROBLEM, initWith, strictPolicy } from './testkit';

/** mulberry32: small, fast, and the same on every machine. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = () => number;
const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length)] as T;
const chance = (rng: Rng, p: number): boolean => rng() < p;

const CATEGORY_WEIGHTS: [UtteranceCategory, number][] = [
  ['thinking', 18], ['answer', 14], ['approach', 10], ['complexity', 8], ['tracing', 6], ['question', 6],
  ['done', 6], ['edgeCase', 5], ['stuck', 5], ['smallTalk', 5], ['startCoding', 4], ['unsure', 3],
  ['repeat', 2], ['timeAsk', 2], ['slower', 1], ['howToSay', 1],
];
const CATEGORY_BAG = CATEGORY_WEIGHTS.flatMap(([c, w]) => Array.from({ length: w }, () => c));
const APPROACHES: (ApproachMatch | null)[] = [
  { id: 'window-last-seen', quality: 'optimal' }, { id: 'window-set', quality: 'optimal' }, { id: 'brute', quality: 'brute' },
  { id: null, quality: 'better' }, { id: null, quality: 'wrong' }, { id: null, quality: 'unclear' },
  { id: null, quality: 'optimal' }, { id: 'no-such-approach', quality: 'brute' }, null,
];
const BIG_O = ['O(n)', 'O(n^2)', 'O(1)', 'O(k)', 'O(n log n)', 'O(min(n, k))'];
const EDGE_IDS = [...PROBLEM.hidden.edgeCases.map((e) => e.id), 'not-an-edge'];
// Mostly a few seconds apart, so a 45-minute interview holds a hundred events or more; now and then a long silence.
const GAPS = [1, 1, 1, 2, 2, 3, 3, 5, 5, 8, 8, 13, 20, 30, 45, 91, 120];
// How long an utterance waited between being heard and being dispatched: mostly a second or two
// (the classifier), sometimes much longer (the interviewer was talking), now and then nonsense.
const LAGS = [0, 0, 0.4, 1, 1, 1.5, 2, 3, 6, 12, -5, Number.NaN];

function randomUtterance(rng: Rng, at: number): PolicyEvent {
  const category = pick(rng, CATEGORY_BAG);
  const also = chance(rng, 0.25) ? [pick(rng, UTTERANCE_CATEGORIES)] : [];
  const talksApproach = category === 'approach' || also.includes('approach');
  const talksComplexity = category === 'complexity' || also.includes('complexity') || chance(rng, 0.15);
  return {
    kind: 'utterance',
    at,
    heardAt: at - pick(rng, LAGS),
    info: {
      // Now and then a long sentence, so rules that look at how much was said get exercised.
      text: chance(rng, 0.2) ? `(${category}) ${'and so on '.repeat(1 + Math.floor(rng() * 12))}`.trim() : `(${category})`,
      category,
      also,
      approach: talksApproach ? pick(rng, APPROACHES) : null,
      time: talksComplexity && chance(rng, 0.7) ? pick(rng, BIG_O) : null,
      space: talksComplexity && chance(rng, 0.5) ? pick(rng, BIG_O) : null,
      edgeIds: chance(rng, 0.2) ? [pick(rng, EDGE_IDS)] : [],
    },
  };
}

/** null: the runner itself failed, so there is no result for that version. */
function randomJudge(rng: Rng): JudgeSummary | null {
  const roll = rng();
  const base = { passed: 13, total: 13, allPassed: true, tooSlow: false, error: null, shortestFail: null };
  if (roll < 0.06) return null;
  if (roll < 0.14) return { ...base, passed: 0, allPassed: false, error: 'NameError: name "seen" is not defined' };
  if (roll < 0.34) return { ...base, passed: 9, allPassed: false, shortestFail: { input: '"abba"', expected: '2', got: '3', edgeId: 'left-backwards' } };
  if (roll < 0.43) return { ...base, passed: 12, allPassed: false, shortestFail: { input: '"dvdf"', expected: '3', got: '2', edgeId: null } };
  if (roll < 0.48) return { ...base, passed: 10, allPassed: false };
  if (roll < 0.65) return { ...base, tooSlow: true };
  return base;
}

function randomReview(rng: Rng): CodeReview | null {
  if (chance(rng, 0.2)) return null;
  return {
    time: pick(rng, BIG_O), space: pick(rng, BIG_O), optimal: chance(rng, 0.6),
    approachId: pick(rng, ['window-last-seen', 'window-set', 'brute', null, 'made-up']),
    quality: [], praise: pick(rng, ["Nice, that's clean.", '', 'Nothing wrong with that.']),
  };
}

function randomEvent(rng: Rng, at: number): PolicyEvent {
  const roll = rng();
  if (roll < 0.45) return randomUtterance(rng, at);
  if (roll < 0.6) return { kind: 'codeChanged', at, lines: 2 + Math.floor(rng() * 13), chars: 57 + Math.floor(rng() * 350) };
  if (roll < 0.65) return { kind: 'run', at, ok: chance(rng, 0.7) };
  if (roll < 0.71) return { kind: 'doneButton', at };
  if (roll < 0.93) return { kind: 'tick', at };
  if (roll < 0.965) return { kind: 'ask', at, text: 'what about this?' };
  if (roll < 0.968) return { kind: 'endPressed', at };
  // Things the controller should not send unasked: the policy must shrug them off.
  if (roll < 0.98) return { kind: 'judged', at, version: 1 + Math.floor(rng() * 5), result: randomJudge(rng) };
  if (roll < 0.99) return { kind: 'reviewed', at, version: 1 + Math.floor(rng() * 5), review: randomReview(rng) };
  return { kind: 'followUpAsked', at, index: Math.floor(rng() * 7) };
}

interface Step {
  event: PolicyEvent;
  decision: Decision;
  before: PolicyView;
  after: PolicyView;
}

/** Runs one random session against a strict policy (its repeated-question guard throws). */
function simulate(seed: number, init: PolicyInit, length: number): Step[] {
  const rng = prng(seed);
  const policy = strictPolicy(init);
  const steps: Step[] = [];
  const queue: PolicyEvent[] = [];
  let at = 0;
  // The controller numbers the code versions: one per "I'm done", whether or not a result comes back.
  let versions = 0;
  let judgedVersion = 0;
  const dispatch = (event: PolicyEvent): void => {
    const before = policy.view();
    const decision = policy.dispatch(event);
    steps.push({ event, decision, before, after: policy.view() });
    if (event.kind === 'judged') judgedVersion = event.version;
    // React as the controller would. Now and then a result is lost, or the review is very late.
    if (decision.effects.includes('judge')) {
      versions += 1;
      if (chance(rng, 0.92)) {
        queue.push({ kind: 'judged', at: event.at + 1 + Math.floor(rng() * 3), version: versions, result: randomJudge(rng) });
      }
    }
    if (decision.effects.includes('review') && chance(rng, 0.85)) {
      // Very late reviews are still in flight when the next version has been judged.
      const late = !chance(rng, 0.85);
      queue.push({ kind: 'reviewed', at: event.at + (late ? 14 + Math.floor(rng() * 200) : 2 + Math.floor(rng() * 4)), version: judgedVersion, review: randomReview(rng) });
    }
    if (decision.followUp && chance(rng, 0.92)) {
      queue.push({ kind: 'followUpAsked', at: event.at + 1, index: pick(rng, decision.followUp.candidates) });
    }
  };
  dispatch({ kind: 'start', at });
  // Stop a few events after the interview has finished: enough to see that it stays silent.
  let afterEnd = 0;
  while (steps.length < length && afterEnd < 6) {
    at += pick(rng, GAPS);
    queue.sort((a, b) => a.at - b.at);
    while (queue[0] && queue[0].at <= at) dispatch(queue.shift() as PolicyEvent);
    dispatch(randomEvent(rng, at));
    if (policy.view().ended) afterEnd += 1;
  }
  return steps;
}

const QUESTION_MOVES: InterviewerMove[] = [
  'askApproachFirst', 'askComplexity', 'challengeComplexity', 'pushOptimize', 'askWalkthrough', 'checkIn', 'hint',
  'scopeCut', 'askFailingInput', 'pointAtBug', 'askOtherCases', 'selfAssess', 'wrapUp',
];
const WORDLESS: InterviewerMove[] = ['silent', 'answer', 'repeat'];
const COMPLEXITY_ASKS: (PendingAsk | null)[] = ['complexity', 'timeComplexity', 'spaceComplexity'];

function has(event: PolicyEvent, category: UtteranceCategory): boolean {
  return event.kind === 'utterance' && (event.info.category === category || event.info.also.includes(category));
}

const EMPTY: Decision = {
  move: 'silent', say: null, rephrase: 'none', effects: [], checks: [], tag: null, note: null,
  askChip: false, hintLevel: null, followUp: null, replayRate: null,
};

/**
 * Checks every invariant on one session. Plain conditions instead of one `expect` per property:
 * there are a few hundred thousand decisions to look at, and only a failure needs a message.
 */
function checkSession(steps: Step[], init: PolicyInit, label: string): void {
  const maxHint = init.config.maxHintLevel;
  const strict = init.style.strictness === 'strict';
  let lastLine: string | null = null;
  let lastHint = 0;
  let hints = 0;
  let finished = false;
  let verifiedSinceEdit = false;
  let judgeOutSince: number | null = null;
  let lastJudge: JudgeSummary | null = null;
  let lastJudgedVersion = 0;
  let pendingSince = 0;
  // The engine's own clock (event times never run backwards) and the last submission: when its
  // "I'm done" was heard, whether its result came back, and whether the code changed after it.
  let clock = 0;
  const submission = { heard: Number.NEGATIVE_INFINITY, at: Number.NEGATIVE_INFINITY, result: false, edited: false };
  const count: Partial<Record<InterviewerMove, number>> = {};
  const covered = new Set<CheckItem>();

  steps.forEach(({ event, decision: d, before, after }, i) => {
    const must = (ok: boolean, what: string): void => {
      if (ok) return;
      if (process.env.DUMP) console.log(JSON.stringify(steps.slice(Math.max(0, i - 6), i + 1).map((x) => ({ e: x.event, d: { move: x.decision.move, say: x.decision.say }, pending: x.after.pending, phase: x.after.phase, cx: x.after.complexity })), null, 1));
      throw new Error(`${label}, step ${i} (${event.kind} at ${event.at}) → ${d.move} "${d.say ?? ''}": ${what}`);
    };
    count[d.move] = (count[d.move] ?? 0) + 1;

    // Nothing is said after finish.
    if (finished) {
      must(isDeepStrictEqual(d, EMPTY), 'said or did something after finish');
      must(isDeepStrictEqual(after, before), 'state changed after finish');
      return;
    }

    // The decision is well formed.
    must((d.say === null) === WORDLESS.includes(d.move), 'say does not fit the move');
    must(d.say === null || (d.say.trim() === d.say && d.say !== ''), 'line is empty or padded');
    must((d.hintLevel !== null) === (d.move === 'hint'), 'hintLevel does not fit the move');
    must((d.rephrase === 'hint') === (d.move === 'hint'), 'rephrase "hint" does not fit the move');
    must((d.followUp !== null) === (d.move === 'followUp'), 'followUp does not fit the move');
    must(d.effects.includes('pickFollowUp') === (d.move === 'followUp'), 'pickFollowUp does not fit the move');
    must((d.replayRate !== null) === (d.move === 'repeat'), 'replayRate does not fit the move');
    must(d.effects.includes('answerQuestion') === (d.move === 'answer'), 'answerQuestion does not fit the move');
    must((d.note !== null) === d.effects.includes('judge'), 'the system note goes with the judge effect');
    must((d.tag !== null) === (event.kind === 'utterance' || event.kind === 'ask'), 'tags are for candidate lines');
    must(new Set(d.effects).size === d.effects.length, 'duplicate effect');
    must(!d.askChip || d.move === 'silent', 'the chip is only shown when the interviewer stays silent');
    for (const c of d.checks) {
      must(CHECK_ITEMS.includes(c.item) && c.state.detail.trim() !== '', 'malformed check');
      must(isDeepStrictEqual(after.checklist[c.item], c.state), `check ${c.item} is not what the view shows`);
    }

    // No line says "wrong", and none asks for the brute force to be written.
    for (const text of [d.say, d.tag, d.note, ...d.checks.map((c) => c.state.detail)]) {
      if (text === null) continue;
      must(!/wrong/i.test(text), `says "wrong": ${text}`);
      must(!/\b(code|write|implement|type)\b[^.?!]*\bbrute/i.test(text), `asks for the brute force: ${text}`);
    }

    // The same question is never asked twice in a row.
    if (d.say !== null) {
      must(!QUESTION_MOVES.includes(d.move) || d.say !== lastLine, 'the same question twice in a row');
      lastLine = d.say;
    } else if (d.move === 'answer') {
      lastLine = null;
    }

    // Hint levels only go up and never pass the maximum.
    if (d.hintLevel !== null) {
      must(d.hintLevel > lastHint && d.hintLevel <= maxHint, `hint level ${d.hintLevel} after ${lastHint} (max ${maxHint})`);
      lastHint = d.hintLevel;
      hints += 1;
    }
    must(after.hintLevel === lastHint && after.checklist.hintsUsed === hints, 'hint counters disagree with the hints given');

    // No ask for an item that is already covered.
    if (event.kind === 'codeChanged') verifiedSinceEdit = false;
    const heard = event.kind === 'utterance' && !['repeat', 'slower', 'howToSay'].includes(event.info.category);
    if (event.kind === 'run' || (heard && has(event, 'tracing') && before.phase !== 'followUp' && before.phase !== 'wrapUp')) {
      verifiedSinceEdit = true;
    }
    if (d.move === 'askComplexity') {
      must(COMPLEXITY_ASKS.includes(after.pending), 'askComplexity without a complexity question pending');
      must(after.pending === 'spaceComplexity' || after.complexity.time === null, 'asked for a time complexity already given');
      must(after.pending === 'timeComplexity' || after.complexity.space === null, 'asked for a space complexity already given');
    }
    // A complexity question does not stay open once they have stated what it asks for, whatever
    // the classifier called the sentence. (A question back to the interviewer is answered first.)
    if (event.kind === 'utterance' && !['repeat', 'slower', 'howToSay', 'question', 'timeAsk'].includes(event.info.category)) {
      const { time, space } = event.info;
      must(time === null || after.pending !== 'timeComplexity', 'time complexity stated, but the question is still open');
      must(space === null || after.pending !== 'spaceComplexity', 'space complexity stated, but the question is still open');
      must((time === null && space === null) || after.pending !== 'complexity', 'complexity stated, but the question is still open');
    }
    // Nothing they said before a wrap-up question or a follow-up could be heard answers it.
    if (event.kind === 'utterance' && Number.isFinite(event.heardAt)) {
      const sinceAsked = Math.min(event.heardAt, event.at) - pendingSince;
      if ((before.pending === 'selfAssess' || before.pending === 'questions') && sinceAsked < 3) {
        must(after.pending === before.pending && !after.ended, 'the wrap-up moved on for words said before its question');
      }
      if (before.pending === 'followUp' && sinceAsked < 1) {
        must(after.pending === 'followUp' && d.move !== 'ackFollowUp', 'a follow-up was answered by words said before it was asked');
      }
    }
    if (after.pending !== before.pending) pendingSince = event.at;
    if (d.move === 'askApproachFirst') {
      must(strict && before.approach === null && before.checklist.approach === undefined, 'asked for an approach it had (or was not strict)');
    }
    if (d.move === 'askWalkthrough' && after.phase === 'afterDone') {
      must(!verifiedSinceEdit, 'asked for a walkthrough right after they traced or ran the code');
    }
    if (d.move === 'askOtherCases') {
      must(!strict && after.edgeIdsCovered.length < PROBLEM.hidden.edgeCases.length, 'askOtherCases when strict or nothing is missing');
    }
    if (d.followUp) {
      const { candidates } = d.followUp;
      must(candidates.length > 0 && new Set(candidates).size === candidates.length, 'bad follow-up candidates');
      must(candidates.every((c) => !before.followUpsAsked.includes(c) && PROBLEM.hidden.followUps[c] !== undefined), 'offered a follow-up already asked');
      must(!after.verbalOnly || d.followUp.verbalOnly, 'a coded follow-up after the ten-minute warning');
    }
    must(d.move !== 'goAhead' || after.phase === 'discussing' || after.phase === 'coding', 'go-ahead outside the working phases');

    // One judge at a time, and the cloud review only for code that passed every hidden test.
    const awaited = event.kind === 'judged' && judgeOutSince !== null;
    if (event.kind === 'judged' && awaited) {
      lastJudge = event.result;
      lastJudgedVersion = event.version;
      judgeOutSince = null;
    }
    // "Passes hidden tests" is written only by a result in which every test passed.
    const passedNow = event.kind === 'judged' && awaited && event.result !== null
      && event.result.allPassed && event.result.error === null;
    must(d.checks.every((c) => c.item !== 'hiddenTests') || passedNow, 'hiddenTests recorded without a passing result');
    // When the tests could not be run, nothing is said and nothing is recorded; and the interview
    // is not left waiting for a result that will never come.
    if (event.kind === 'judged' && event.result === null) {
      must(isDeepStrictEqual(d, EMPTY), 'reacted to a judge that did not run');
      must(after.pending === before.pending && isDeepStrictEqual(after.checklist, before.checklist), 'a judge that did not run changed the checklist');
      must(!awaited || after.phase !== 'afterDone', 'still waiting on a judge that did not run');
    }
    // A review of an older version (or of one nobody judged) is ignored. Only the clock moves.
    if (event.kind === 'reviewed' && event.version !== lastJudgedVersion) {
      must(isDeepStrictEqual(d, EMPTY), 'acted on a review of another version');
      must(isDeepStrictEqual({ ...after, verbalOnly: before.verbalOnly }, before), 'a review of another version changed the state');
    }
    if (d.effects.includes('judge')) {
      must(judgeOutSince === null || event.at - judgeOutSince >= 90, 'a second judge while one is running');
      judgeOutSince = event.at;
      lastJudge = null;
    }
    // One "I'm done" is one submission: another in the same breath, with no edit since, runs
    // nothing. (After a result that never came, it does: that is the retry.)
    if (Number.isFinite(event.at)) clock = Math.max(clock, event.at);
    const heardNow = event.kind === 'utterance' && Number.isFinite(event.heardAt) ? Math.min(event.heardAt, clock) : clock;
    if (event.kind === 'judged' && awaited && event.result !== null) submission.result = true;
    if (event.kind === 'codeChanged' && clock > submission.at + 3) submission.edited = true;
    if (d.effects.includes('judge')) {
      must(!submission.result || submission.edited || heardNow - submission.heard >= 4, 'the same submission judged twice');
      Object.assign(submission, { heard: heardNow, at: clock, result: false, edited: false });
    }
    const judgedNow: JudgeSummary | null = lastJudge;
    if (d.effects.includes('review')) {
      must(judgedNow !== null && judgedNow.allPassed && judgedNow.error === null, 'cloud review requested for code that did not pass');
    }
    if (d.move === 'askFailingInput' || d.move === 'pointAtBug') {
      must(judgedNow !== null && (!judgedNow.allPassed || judgedNow.error !== null), 'pointed at a bug the tests did not find');
    }

    // The view only moves forward.
    for (const item of CHECK_ITEMS) {
      if (after.checklist[item]) covered.add(item);
      else must(!covered.has(item), `${item} was covered and is not any more`);
    }
    must(after.checklist.stuckSec >= before.checklist.stuckSec, 'stuck time went down');
    must(!before.verbalOnly || after.verbalOnly, 'verbalOnly was switched off');
    must(before.followUpsAsked.every((f, k) => after.followUpsAsked[k] === f), 'follow-up history was rewritten');
    must(after.ended === (after.phase === 'ended') && after.ended === d.effects.includes('finish'), 'ended, phase and finish disagree');
    must(!after.ended || after.pending === null, 'still waiting for an answer after the end');
    must((after.pending !== 'selfAssess' && after.pending !== 'questions') || after.phase === 'wrapUp', 'wrap-up question outside the wrap-up');
    must(after.pending !== 'followUp' || after.phase === 'followUp', 'follow-up pending outside the follow-up phase');
    if (init.config.totalSec === null) {
      must(d.move !== 'timeWarning' && d.move !== 'scopeCut' && !after.verbalOnly, 'a time rule fired in practice mode');
    } else if (event.kind === 'tick' && event.at >= init.config.totalSec) {
      must(after.phase === 'wrapUp' || after.phase === 'ended', 'still going after time was up');
    }
    if (d.effects.includes('finish')) finished = true;
  });

  // Things that happen at most once, or a bounded number of times, per interview.
  expect(count.opening, label).toBe(1);
  for (const move of ['askApproachFirst', 'selfAssess', 'wrapUp', 'scopeCut', 'timeWarning', 'askOtherCases'] as const) {
    expect(count[move] ?? 0, `${label}: ${move}`).toBeLessThanOrEqual(1);
  }
  expect(count.followUp ?? 0, label).toBeLessThanOrEqual(2);
  expect(count.pushOptimize ?? 0, label).toBeLessThanOrEqual(4);
}

const SETUPS: [string, PolicyInit][] = [
  ['strict · 45 min', initWith()],
  ['collaborative · 45 min', initWith({ strictness: 'collaborative' })],
  ['strict · practice', initWith({ format: 'practice' }, { totalSec: null })],
  ['collaborative · 10 min · 3 hints', initWith({ strictness: 'collaborative' }, { totalSec: 600, warnAtSecLeft: [300, 120], maxHintLevel: 3, stuckAfterSec: 30 })],
];
const SEEDS = Array.from({ length: 500 }, (_, i) => i + 1);

describe.each(SETUPS)('invariants over random sessions: %s', (name, init) => {
  it('every decision is well formed, polite, never repeated, and consistent with the checklist', () => {
    for (const seed of SEEDS) checkSession(simulate(seed, init, 400), init, `${name} seed ${seed}`);
  });

  it('the same sequence of events gives the same decisions', () => {
    for (const seed of SEEDS.slice(0, 40)) {
      const steps = simulate(seed, init, 400);
      const replay = createPolicy(init);
      for (const [i, step] of steps.entries()) {
        expect(replay.dispatch(step.event), `${name} seed ${seed} step ${i}`).toEqual(step.decision);
        expect(replay.view(), `${name} seed ${seed} step ${i}`).toEqual(step.after);
      }
      // And the generator itself is deterministic, or the seeds above would prove nothing.
      expect(simulate(seed, init, 400).map((s) => s.event)).toEqual(steps.map((s) => s.event));
    }
  });

  it('an interview never hangs: left alone after "I\'m done", in a follow-up or in the wrap-up, it ends by itself', () => {
    for (const seed of SEEDS.slice(0, 120)) {
      const steps = simulate(seed, init, 20 + (seed * 7) % 160);
      const policy = createPolicy(init);
      for (const step of steps) policy.dispatch(step.event);
      const start = steps.at(-1)?.event.at ?? 0;
      const from = policy.view().phase;
      for (let s = 1; s <= 700; s += 1) policy.dispatch({ kind: 'tick', at: start + s });
      // Still working on the problem is fine (a candidate may think as long as they like in
      // practice mode); waiting forever on the pipeline, a follow-up or a goodbye is not.
      expect(['discussing', 'coding', 'ended'], `${name} seed ${seed}, left alone in ${from}`).toContain(policy.view().phase);
    }
  });
});

describe('the random sessions are worth something', () => {
  it('between them they reach every move the policy can make', () => {
    const seen = new Set<InterviewerMove>();
    const phases = new Set<string>();
    for (const [, init] of SETUPS) {
      for (const seed of SEEDS) {
        for (const step of simulate(seed, init, 400)) {
          seen.add(step.decision.move);
          phases.add(step.after.phase);
        }
      }
    }
    const expected: InterviewerMove[] = [
      'silent', 'opening', 'answer', 'askApproachFirst', 'askComplexity', 'challengeComplexity', 'pushOptimize',
      'askWalkthrough', 'goAhead', 'checkIn', 'hint', 'scopeCut', 'askFailingInput', 'pointAtBug', 'askOtherCases',
      'followUp', 'ackFollowUp', 'timeWarning', 'timeAnswer', 'repeat', 'ack', 'selfAssess', 'wrapUp',
    ];
    expect(expected.filter((m) => !seen.has(m))).toEqual([]);
    expect([...phases].sort()).toEqual(['afterDone', 'coding', 'discussing', 'ended', 'followUp', 'wrapUp']);
  });
});
