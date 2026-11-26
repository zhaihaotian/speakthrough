// The invariants suite extended to the v0.3 events (turn, spoken, floor), over seeded pseudo-random
// sessions: never "wrong", never agreement when the stated value differs or the code crashed, never
// silent when a reply is owed, nothing unprompted while the candidate holds the floor, brain words
// within the limits, well-formed v0.3 decisions, and the same events always give the same decisions.

import { describe, expect, it } from 'vitest';
import { UTTERANCE_CATEGORIES } from '@/contracts';
import type {
  BrainIntent, BrainTurn, CandidateTurn, CodeFacts, Decision, JudgeSummary, PolicyEvent, PolicyInit, TurnBrief,
  UtteranceCategory,
} from '@/contracts';
import { SCRIPTED_BRAIN, SUMMARY_V1, SUMMARY_V2 } from '../fixtures/evidenceCoinChange';
import { createPolicy } from '../policy';
import { AGREEMENT, questionSentence, sentenceCount, wordCount } from './cues';
import { createEngine } from './engine';
import { evidenceInit } from './evidenceDriver';
import { statedValue, sameValue } from './numbers';
import { initWith } from './testkit';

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

const TEXTS = [
  'um', 'uh ah', 'so I keep a table', 'we return -1', 'it returns zero', 'I think it returns 0', 'this is so frustrating',
  'let me run it first', 'what do you mean', 'is that okay', 'line 3 looks off', "I'm done", 'hmm so then', 'I will use dynamic programming',
  'it is O(n) time', "I'm stuck", 'can you repeat that', 'how much time is left', 'Yes, you are right',
];
const SAYS = [
  'Okay. What happens on line 10 there?', "That's wrong. Look again.", 'Yes, exactly. Good.', 'Sure. Go ahead. Run it. Now.',
  'I will add a check for that.', `Okay ${'and then '.repeat(20)}go.`, 'What are the time and space complexity?',
  'Think about smaller amounts first.', 'Sure, go ahead and run it.', 'Line 3 parses fine. Which part are you unsure about?',
  "That's okay, you're close.", 'Right, -1. What does line 10 do?',
];
const INTENTS: BrainIntent[] = ['ack', 'answer', 'answerCode', 'confirm', 'probe', 'correct', 'hint', 'goAhead', 'askComplexity', 'askWalkthrough', 'askEdgeCases', 'rephraseLast', 'encourage'];
const BASES = Object.values(SCRIPTED_BRAIN);
const CATS: UtteranceCategory[] = [...UTTERANCE_CATEGORIES, 'thinking', 'thinking', 'answer', 'answer', 'approach'];

function randomTurn(rng: Rng, at: number): CandidateTurn {
  const text = pick(rng, TEXTS);
  const category = pick(rng, CATS);
  return {
    id: `t${at}`, text, draft: text, typed: chance(rng, 0.1), lang: 'en', closedBy: pick(rng, ['silence', 'silence', 'silence', 'ask', 'cap'] as const), startedAt: at - 3,
    info: {
      text, category, also: chance(rng, 0.2) ? [pick(rng, UTTERANCE_CATEGORIES)] : [],
      approach: category === 'approach' ? pick(rng, [{ id: 'dp-table', quality: 'optimal' as const }, { id: null, quality: 'unclear' as const }, null]) : null,
      time: chance(rng, 0.15) ? 'O(n)' : null, space: chance(rng, 0.1) ? 'O(n)' : null,
      edgeIds: chance(rng, 0.1) ? ['impossible'] : [],
    },
  };
}

function randomBrain(rng: Rng, turn: CandidateTurn): BrainTurn | null {
  if (chance(rng, 0.4)) return null;
  const base = pick(rng, BASES);
  const silent = chance(rng, 0.15);
  return {
    engine: 'cloud', latencyMs: 900,
    verdict: {
      ...base, heard: turn.text, kind: turn.info.category, also: turn.info.also, approach: turn.info.approach,
      time: turn.info.time, space: turn.info.space, edgeIds: turn.info.edgeIds, answersPending: chance(rng, 0.6),
      answerValue: chance(rng, 0.3) ? pick(rng, ['-1', '0', null]) : null, act: silent ? 'silent' : 'reply',
      say: silent ? null : pick(rng, SAYS), intent: silent ? null : pick(rng, INTENTS),
      guardNote: !silent && chance(rng, 0.05) ? 'says wrong' : null,
    },
  };
}

const FACTS: CodeFacts[] = [
  { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: true },
  { lines: [{ line: 3, text: '    dp[0] = 0 ' }], missingLines: [], syntax: { ok: true, line: null, message: null }, codeLines: 11, changedSinceJudge: false },
  { lines: [], missingLines: [40], syntax: { ok: false, line: 11, message: "expected ':'" }, codeLines: 13, changedSinceJudge: true },
  // Python 3.10+ adds a sentence of its own (review m5).
  { lines: [], missingLines: [], syntax: { ok: false, line: 3, message: 'invalid syntax. Perhaps you forgot a comma?' }, codeLines: 9, changedSinceJudge: true },
];

/** Every hidden test passes (wave 4: the complexity question after the pass is capped too). */
const PASSED: JudgeSummary = { passed: 15, total: 15, allPassed: true, tooSlow: false, error: null, shortestFail: null };

interface Step {
  event: PolicyEvent;
  decision: Decision;
  brief: TurnBrief | null;
  floorBefore: boolean;
  /** The view after the decision: what is pending, the phase, and the time claim. */
  after: { pending: string | null; phase: string; time: string | null };
}

function simulate(seed: number, init: PolicyInit, length: number, hybrid = false): Step[] {
  const rng = prng(seed);
  const policy = createEngine(init, {
    onRepeatedQuestion: (line) => {
      if (process.env.DUMP) console.log(JSON.stringify(steps.slice(-8).map((x) => [x.event.kind, x.event.at, 'outcome' in x.event ? x.event.outcome : '', x.decision.move, x.decision.say]), null, 0));
      throw new Error(`same question twice: ${line}`);
    },
  });
  const steps: Step[] = [];
  const waiting: Decision[] = [];
  const judges: PolicyEvent[] = [];
  let at = 0;
  let version = 0;
  const dispatch = (event: PolicyEvent, brief: TurnBrief | null = null): Decision => {
    const floorBefore = policy.view().floorOpen ?? false;
    const decision = policy.dispatch(event);
    const view = policy.view();
    steps.push({ event, decision, brief, floorBefore, after: { pending: view.pending, phase: view.phase, time: view.complexity.time } });
    if (decision.move !== 'silent' && (decision.say !== null || decision.move === 'answer' || decision.move === 'repeat')) waiting.push(decision);
    if (decision.effects.includes('judge')) {
      version += 1;
      if (chance(rng, 0.9)) judges.push({ kind: 'judged', at: at + 1, version, result: pick(rng, [SUMMARY_V1, SUMMARY_V2, null, { ...SUMMARY_V1, shortestFail: SUMMARY_V1.shortestFail ? { ...SUMMARY_V1.shortestFail, crash: null, got: '3' } : null } as JudgeSummary, PASSED]) });
    }
    return decision;
  };
  const speak = (d: Decision, outcome: 'played' | 'interrupted' | 'dropped'): void => {
    dispatch({ kind: 'spoken', at, move: d.move, line: d.say ?? '(answer)', outcome });
  };
  dispatch({ kind: 'start', at: 0 });
  while (steps.length < length && !policy.view().ended) {
    at += pick(rng, [0.5, 1, 1, 2, 3, 5, 8, 20, 60]);
    while (judges[0] && judges[0].at <= at) dispatch(judges.shift() as PolicyEvent);
    const roll = rng();
    if (roll < 0.3) {
      if (!(policy.view().floorOpen ?? false)) dispatch({ kind: 'floor', at, open: true });
      at += 2;
      // Lines still waiting when a real turn closes are dropped (ordering rule 4); one may be playing.
      if (waiting.length > 0 && chance(rng, 0.3)) speak(waiting.shift() as Decision, 'interrupted');
      while (waiting.length > 0) speak(waiting.shift() as Decision, 'dropped');
      const turn = randomTurn(rng, at);
      const facts = pick(rng, FACTS);
      const request = { at, heardAt: at - pick(rng, [0, 0.5, 1.2, 3]), turn, facts };
      const brief = policy.brief(request);
      const mode = hybrid ? { rulesMaySpeak: false } : {};
      let d = dispatch({ kind: 'turn', ...request, brain: brief.callBrain ? randomBrain(rng, turn) : null, ...mode }, brief);
      // Wave 10: the session asks again for the same turn (routing.brain.attempts = 2), then leaves it.
      if (hybrid && d.unanswered === true) {
        const again = policy.brief(request);
        // Wave 12 (S1): the last attempt says so; soft guards then keep the words.
        d = dispatch({ kind: 'turn', ...request, brain: again.callBrain ? randomBrain(rng, turn) : null, ...mode, finalAttempt: true }, again);
      }
      if (chance(rng, 0.9)) dispatch({ kind: 'floor', at, open: false });
    } else if (roll < 0.55) {
      while (waiting.length > 0) speak(waiting.shift() as Decision, chance(rng, 0.85) ? 'played' : 'dropped');
    } else if (roll < 0.65) {
      dispatch({ kind: 'codeChanged', at, lines: 3 + Math.floor(rng() * 10), chars: 60 + Math.floor(rng() * 300) });
    } else if (roll < 0.68) {
      dispatch({ kind: 'doneButton', at });
    } else if (roll < 0.7) {
      dispatch({ kind: 'run', at, ok: true });
    } else if (roll < 0.705) {
      dispatch({ kind: 'endPressed', at });
    } else {
      dispatch({ kind: 'tick', at });
    }
  }
  return steps;
}

function replied(d: Decision): boolean {
  return d.move !== 'silent' || d.effects.some((e) => e === 'judge' || e === 'answerQuestion' || e === 'finish');
}

const COMPLEXITY_PENDING = ['complexity', 'timeComplexity', 'spaceComplexity'];

function check(steps: Step[], label: string, hybrid = false): void {
  const droppedLines = new Set<string>();
  const modelLines = new Set<string>();
  let v3 = false;
  let finished = false;
  let complexityAsked = false;
  // Complexity questions said before the code passed, minus the ones whose line was dropped.
  const asks: string[] = [];
  const asksAfter: string[] = [];
  steps.forEach(({ event, decision: d, brief, floorBefore, after }, i) => {
    if (finished) return;
    if (d.effects.includes('finish')) finished = true;
    if (event.kind === 'turn' || event.kind === 'spoken' || event.kind === 'floor') v3 = true;
    const must = (ok: boolean, what: string): void => {
      if (!ok) throw new Error(`${label} step ${i} (${event.kind} at ${event.at}) → ${d.move} "${d.say ?? ''}": ${what}`);
    };
    // Wave 12, P2: in hybrid the model's words are no longer guarded for style ('says wrong', the
    // go-ahead and complexity-order rules, "may not speak", length on the final attempt): those
    // invariants hold for layer 1's lines and for the rule-only path only.
    if (hybrid && d.words === 'brain' && d.say !== null) modelLines.add(d.say);
    // A replay or rewording says the model's own earlier line again.
    const modelWords = hybrid && (d.words === 'brain' || (d.say !== null && modelLines.has(d.say)));
    for (const text of [d.say, d.tag]) if (text && !modelWords) must(!/wrong/i.test(text), 'says wrong');
    if (event.kind === 'start' || !v3) return;
    // Lead decision 4 (fix wave): never an agreeing go-ahead without a time claim once the
    // complexity was asked for, and the complexity question at most twice before the code passes.
    if (!modelWords) must(!(d.move === 'goAhead' && complexityAsked && after.time === null), 'go-ahead without a time claim');
    const asksComplexity = d.move !== 'challengeComplexity' && d.move !== 'repeat' && COMPLEXITY_PENDING.includes(after.pending ?? '')
      && (d.move === 'askComplexity' || d.move === 'rephraseLast' || /complexit|running time|work grow|extra memory|how fast/i.test(questionSentence(d.say ?? '') ?? ''));
    if (asksComplexity) complexityAsked = true;
    if (asksComplexity && !modelWords && (after.phase === 'discussing' || after.phase === 'coding') && d.say !== null) asks.push(d.say);
    if (event.kind === 'spoken' && event.outcome === 'dropped') {
      const k = asks.lastIndexOf(event.line);
      if (k >= 0) asks.splice(k, 1);
    }
    must(asks.length <= 2, `complexity asked ${asks.length} times before the code passed`);
    // Lead decision 7 (wave 4): after the pass at most two asks too, and never the parking line.
    if (asksComplexity && !modelWords && after.phase === 'afterDone' && d.say !== null) asksAfter.push(d.say);
    if (event.kind === 'spoken' && event.outcome === 'dropped') {
      const k = asksAfter.lastIndexOf(event.line);
      if (k >= 0) asksAfter.splice(k, 1);
    }
    if (event.kind === 'judged' && event.result?.allPassed) asksAfter.length = 0;
    must(asksAfter.length <= 2, `complexity asked ${asksAfter.length} times after the code passed`);
    if (after.phase === 'afterDone' || after.phase === 'followUp') must(!/see it in code|come back to (complexity|that)/i.test(d.say ?? ''), 'parking line after the pass');
    must(d.rephrase === 'none', 'v0.3 decisions are never reworded');
    must(d.words === 'bank' || d.words === 'brain', 'words not set');
    must(d.intent === null || d.words === 'brain', 'an intent on a bank line');
    must(d.replayRate === null || d.move === 'repeat' || d.move === 'rephraseLast', 'replayRate on another move');
    const wordless = d.move === 'silent' || d.move === 'repeat' || (d.move === 'answer' && d.effects.includes('answerQuestion'));
    must((d.say === null) === wordless, 'say does not fit the move');
    must(!d.askChip || d.move === 'silent', 'the chip only with silence');
    // Wave 4 (ACC-m5 / N10): every bank line has at most two sentences (the opening reads the problem).
    if (d.words === 'bank' && d.say !== null && d.move !== 'opening' && d.replayRate === null) must(sentenceCount(d.say) <= 2, 'bank line of more than two sentences');
    if (d.words === 'brain' && d.say !== null) {
      const finalAttempt = event.kind === 'turn' && event.finalAttempt === true;
      if (!(hybrid && finalAttempt)) must(sentenceCount(d.say) <= 2 && wordCount(d.say) <= 35, 'brain words too long');
      must(!/\bI(?:'ll| will) (?:add|fix|write)\b/i.test(d.say), 'role confusion');
    }
    // Nothing unprompted while the candidate holds the floor.
    if (floorBefore) {
      must(d.unprompted !== true, 'unprompted line while the floor is open');
      if (event.kind === 'tick' || event.kind === 'codeChanged') must(d.move === 'silent', 'a line over an open turn');
    }
    if (event.kind === 'spoken' && event.outcome === 'dropped') droppedLines.add(event.line);
    if (event.kind !== 'turn' || !brief) return;
    if (hybrid) {
      // Wave 10, decisions 1 and 2: no layer-1 line as a reaction. Unanswered says nothing and does
      // nothing; a bank line only where it is not a reaction (the judge, a fixed line, a replay, the
      // dropped reply said now).
      if (d.unanswered === true) {
        must(d.say === null && d.move === 'silent' && d.effects.length === 0 && d.checks.length === 0, 'unanswered with content');
        return;
      }
      // Fifth replay of wave 12: the final attempt of an owed turn with no usable model words says
      // layer 1's line (silence is the worse failure).
      const lastWord = event.finalAttempt === true && (brief.mustReply || brief.addressed);
      const exception = d.effects.includes('judge') || brief.mandatory || d.move === 'repeat' || d.replayRate !== null
        || (d.say !== null && droppedLines.has(d.say)) || lastWord;
      if (d.words !== 'brain' && !exception) {
        must(d.say === null, 'a layer-1 line as a reaction in hybrid mode');
        must(!d.effects.includes('answerQuestion'), 'the clarifier as a reaction in hybrid mode');
      }
    }
    // Never silent when a reply is owed. The brain may say a timing-only answer is not one (cut off
    // mid-sentence), but not when it carries what the question asked: a complexity, a value.
    const v = event.brain?.verdict;
    const ask = brief.pending?.ask ?? null;
    const brainAnswers = !v || v.answersPending
      || (['complexity', 'timeComplexity', 'spaceComplexity', 'confirmComplexity'].includes(ask ?? '') && (v.time !== null || v.space !== null))
      || (ask === 'failingInput' && v.answerValue !== null);
    const owedOnly = brief.mustReply && !brief.addressed && !brief.answersPending;
    if (brief.addressed || owedOnly || (brief.answersPending && brainAnswers)) must(replied(d), 'silent on a turn that must be answered');
    // Never agreement when the stated value differs from the expected one, or the code crashed.
    if (brief.failing && brief.answersPending && d.say) {
      const value = event.brain?.verdict.answerValue ?? statedValue(event.turn.text);
      const differs = brief.failing.crashed || value === null || !sameValue(value, brief.failing.expected);
      if (differs) must(!AGREEMENT.test(d.say), 'agrees with a value that differs');
    }
    if (!hybrid && !brief.maySpeak && !brief.addressed) must(d.say === null || d.words === 'bank', 'brain words when it may not speak');
  });
}

const SETUPS: [string, PolicyInit][] = [
  ['coin-change · strict · practice', evidenceInit()],
  ['coin-change · collaborative', evidenceInit({ strictness: 'collaborative' })],
  ['scenario · strict · 45 min', initWith()],
];
const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);

describe.each(SETUPS)('v0.3 invariants over random sessions: %s', (name, init) => {
  it('never wrong, never agreement on a differing value, never silent when owed, nothing unprompted on an open floor', () => {
    for (const seed of SEEDS) check(simulate(seed, init, 300), `${name} seed ${seed}`);
  });

  it('deterministic: the same events give the same decisions and the same view', () => {
    for (const seed of SEEDS.slice(0, 30)) {
      const steps = simulate(seed, init, 300);
      const replay = createPolicy(init);
      for (const [i, step] of steps.entries()) {
        expect(replay.dispatch(step.event), `${name} seed ${seed} step ${i}`).toEqual(step.decision);
      }
    }
  });
});

describe.each(SETUPS)('wave 10, hybrid (rulesMaySpeak false): %s', (name, init) => {
  it('no layer-1 line as a reaction, unanswered decisions are empty, and the v0.3 invariants hold', () => {
    for (const seed of SEEDS) check(simulate(seed, init, 300, true), `${name} hybrid seed ${seed}`, true);
  });

  it('deterministic: the same events give the same decisions', () => {
    for (const seed of SEEDS.slice(0, 30)) {
      const steps = simulate(seed, init, 300, true);
      const replay = createPolicy(init);
      for (const [i, step] of steps.entries()) {
        expect(replay.dispatch(step.event), `${name} hybrid seed ${seed} step ${i}`).toEqual(step.decision);
      }
    }
  });

  it('the hybrid sessions reach unanswered turns, accepted words and the exceptions', () => {
    let unanswered = 0;
    let brain = 0;
    let judge = 0;
    for (const seed of SEEDS) {
      for (const s of simulate(seed, init, 300, true)) {
        if (s.event.kind !== 'turn') continue;
        if (s.decision.unanswered === true) unanswered += 1;
        if (s.decision.words === 'brain') brain += 1;
        if (s.decision.effects.includes('judge')) judge += 1;
      }
    }
    expect(unanswered).toBeGreaterThan(50);
    expect(brain).toBeGreaterThan(50);
    expect(judge).toBeGreaterThan(5);
  });
});

describe('the random v0.3 sessions are worth something', () => {
  it('they reach the v0.3 moves, accepted brain words, rejected ones, dropped lines and the judge', () => {
    const moves = new Set<string>();
    const words = new Set<string>();
    let dropped = 0;
    for (const [, init] of SETUPS) {
      for (const seed of SEEDS) {
        for (const s of simulate(seed, init, 300)) {
          moves.add(s.decision.move);
          if (s.event.kind === 'turn') words.add(s.decision.words ?? '');
          if (s.event.kind === 'spoken' && s.event.outcome === 'dropped') dropped += 1;
        }
      }
    }
    for (const m of ['react', 'answerCode', 'probe', 'encourage', 'rephraseLast', 'askFailingInput', 'ack', 'answer']) expect(moves, m).toContain(m);
    expect([...words].sort()).toEqual(['bank', 'brain']);
    expect(dropped).toBeGreaterThan(50);
  });
});
