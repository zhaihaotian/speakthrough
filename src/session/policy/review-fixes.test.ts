// Regression tests for the iteration-2 review of the supervisor: a brain silence never silences a
// turn that must be answered and never closes the question it did not answer; a dropped line undoes
// what it started; a reply owed from a dropped line is settled by a turn that goes to the judge; the
// brief offers a hint only when layer 1 gives one; no agreement word while a failing value is open.

import { describe, expect, it } from 'vitest';
import type { BrainTurn, BrainVerdict, CandidateTurn, CodeFacts, Decision, Policy, PolicyInit } from '@/contracts';
import { AGREEMENT } from './cues';
import { evidenceTurn, replayEvidence } from './evidenceDriver';
import { scriptedBrainTurn } from '../fixtures/evidenceCoinChange';
import { OPTIMAL, begin, initWith, turnOf } from './testkit';

const NO_FACTS: CodeFacts = { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: true };

function brainOf(turn: CandidateTurn, patch: Partial<BrainVerdict>): BrainTurn {
  const i = turn.info;
  return {
    engine: 'cloud', latencyMs: 800,
    verdict: {
      heard: turn.text, kind: i.category, also: i.also, answersPending: false, approach: i.approach, time: i.time,
      space: i.space, edgeIds: i.edgeIds, answerValue: null, lineRefs: [], act: 'silent', say: null, intent: null,
      guardNote: null, ...patch,
    },
  };
}

function turnAt(p: Policy, at: number, heardAt: number, turn: CandidateTurn, brain: BrainTurn | null = null): Decision {
  return p.dispatch({ kind: 'turn', at, heardAt, turn, facts: NO_FACTS, brain });
}

function play(p: Policy, at: number, d: Decision, outcome: 'played' | 'dropped' = 'played'): void {
  p.dispatch({ kind: 'spoken', at, move: d.move, line: d.say ?? '(answer)', outcome });
}

/** Approach stated at 20 (askComplexity), its line played until 24. */
function complexityAsked(init?: PolicyInit): Policy {
  const p = begin(init);
  const d = turnAt(p, 20, 19, turnOf('I keep a window and the last index of each character', 'approach', { approach: OPTIMAL }));
  expect(d.move).toBe('askComplexity');
  play(p, 24, d);
  expect(p.view().pending).toBe('complexity');
  return p;
}

const replied = (d: Decision): boolean => d.move !== 'silent' || d.effects.some((e) => e === 'judge' || e === 'answerQuestion' || e === 'finish');

describe('M1: a brain silence cannot silence a turn that must be answered', () => {
  it('a stated complexity answers the complexity question, whatever the brain says about answersPending', () => {
    const p = complexityAsked();
    const turn = turnOf('it is linear time and constant space', 'complexity', { time: 'O(n)', space: 'O(1)' });
    const req = { at: 32, heardAt: 30, turn, facts: NO_FACTS };
    expect(p.brief(req)).toMatchObject({ answersPending: true, mustReply: true });
    const d = turnAt(p, 32, 30, turn, brainOf(turn, { answersPending: false, act: 'silent' }));
    expect(replied(d)).toBe(true);
    expect(d.words).toBe('bank');
  });

  it('a value stated for the failing input answers it, even when the brain says it does not', () => {
    const r = replayEvidence({ track: 'R', until: 395 });
    const turn = evidenceTurn(33, 'R', 401.5);
    const d = r.policy.dispatch({
      kind: 'turn', at: 401.5, heardAt: 399, turn, facts: NO_FACTS,
      brain: brainOf(turn, { answersPending: false, answerValue: '-1', act: 'silent' }),
    });
    expect(replied(d)).toBe(true);
  });
});

describe('M2: a brain silence leaves the open question open, exactly as it was', () => {
  it('a thinking turn the brain stays silent on keeps "complexity" pending; the real answer later is an answer', () => {
    const p = complexityAsked();
    const thinking = turnOf('hmm so let me think', 'thinking');
    const d = turnAt(p, 32, 30, thinking, brainOf(thinking, { answersPending: false, act: 'silent' }));
    // Wave 8, decision 1: the silent verdict is decided as layer 1 alone ('bank', was 'brain').
    expect(d).toMatchObject({ move: 'silent', words: 'bank' });
    expect(p.view().pending).toBe('complexity');
    const answer = turnOf('it is O(n) time and O(k) space', 'complexity', { time: 'O(n)', space: 'O(k)' });
    const b = p.brief({ at: 40, heardAt: 39, turn: answer, facts: NO_FACTS });
    expect(b).toMatchObject({ pending: { ask: 'complexity', secAgo: 16 }, answersPending: true, mustReply: true });
  });
});

/** Approach and code by 40 (coding, nothing pending), the floor closed: the stuck clock runs. */
function coding(init: PolicyInit = initWith()): Policy {
  const p = begin(init);
  const d = turnAt(p, 20, 19, turnOf('a window with the last index; O(n) time, O(k) space', 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }));
  play(p, 22, d);
  p.dispatch({ kind: 'codeChanged', at: 40, lines: 9, chars: 280 });
  p.dispatch({ kind: 'floor', at: 40, open: false });
  return p;
}

/** Ticks every 5 s from `from` until a line comes; returns it and its time. */
function nextLine(p: Policy, from: number, until = from + 1200): { d: Decision; at: number } {
  for (let at = from; at <= until; at += 5) {
    const d = p.dispatch({ kind: 'tick', at });
    if (d.move !== 'silent') return { d, at };
  }
  throw new Error(`no line between ${from} and ${until}`);
}

describe('M3: a dropped unprompted line was never said: what it started is undone', () => {
  it('a dropped check-in is asked again on a later stuck tick, not skipped for a hint', () => {
    const p = coding();
    const first = nextLine(p, 45);
    expect(first.d.move).toBe('checkIn');
    play(p, first.at + 1, first.d, 'dropped');
    expect(p.view().pending).toBeNull();
    const again = nextLine(p, first.at + 5);
    expect(again.d.move).toBe('checkIn');
  });

  it('a dropped hint is not counted, and the same rung comes again', () => {
    const p = coding();
    const check = nextLine(p, 45);
    play(p, check.at + 2, check.d);
    const hint = nextLine(p, check.at + 5);
    expect(hint.d.move).toBe('hint');
    const used = p.view().checklist.hintsUsed;
    expect(used).toBe(1);
    play(p, hint.at + 1, hint.d, 'dropped');
    expect(p.view()).toMatchObject({ hintLevel: 0, checklist: { hintsUsed: 0 } });
    const again = nextLine(p, hint.at + 5);
    expect(again.d).toMatchObject({ move: 'hint', say: hint.d.say, hintLevel: hint.d.hintLevel });
    expect(p.view().checklist.hintsUsed).toBe(1);
  });

  it('a dropped time warning is said on a later quiet tick', () => {
    const p = coding(initWith({}, { totalSec: 2700 }));
    let warn: { d: Decision; at: number } | null = null;
    for (let at = 45; at <= 2400 && !warn; at += 5) {
      const d = p.dispatch({ kind: 'tick', at });
      if (d.move === 'timeWarning') warn = { d, at };
      else if (d.move !== 'silent') play(p, at + 1, d);
      // Sign of life now and then, so the stuck rule does not take every tick.
      if (at % 100 === 0) p.dispatch({ kind: 'codeChanged', at, lines: 9, chars: 280 + at });
    }
    if (!warn) throw new Error('no time warning');
    play(p, warn.at + 1, warn.d, 'dropped');
    const again = nextLine(p, warn.at + 5, warn.at + 60);
    expect(again.d.move).toBe('timeWarning');
  });
});

describe('M4: a reply owed from a dropped line is settled by a turn that goes to the judge', () => {
  it('after "I\'m done" goes to the judge, a later thinking-aloud turn gets no line', () => {
    const p = coding();
    const q = turnAt(p, 60, 59, turnOf('can k be zero?', 'question'));
    expect(replied(q)).toBe(true);
    play(p, 62, q, 'dropped');
    const done = turnAt(p, 70, 69, turnOf("okay I'm done", 'done'));
    expect(done.effects).toContain('judge');
    const thinking = turnOf('so here I loop over the string', 'thinking');
    expect(p.brief({ at: 80, heardAt: 79, turn: thinking, facts: NO_FACTS })).toMatchObject({ mustReply: false });
  });
});

describe('M5: brief.hint only when layer 1 gives a hint now', () => {
  it('"I don\'t know the complexity" while complexity is pending: no hint offered; a brain hint is refused', () => {
    const p = complexityAsked();
    const stuck = turnOf("I don't know the complexity", 'stuck');
    const b = p.brief({ at: 32, heardAt: 30, turn: stuck, facts: NO_FACTS });
    expect(b.hint).toBeNull();
    const d = turnAt(p, 32, 30, stuck, brainOf(stuck, { act: 'reply', say: 'Think about how often each character is visited.', intent: 'hint' }));
    expect(d.move).not.toBe('hint');
    expect(d.words).toBe('bank');
    expect(p.view()).toMatchObject({ hintLevel: 0, checklist: { hintsUsed: 0 } });
  });

  it('when layer 1 does give a hint, the brief offers exactly that rung', () => {
    const p = coding();
    const stuck = turnOf("I'm stuck", 'stuck');
    const b = p.brief({ at: 60, heardAt: 59, turn: stuck, facts: NO_FACTS });
    expect(b.fallback.move).toBe('hint');
    expect(b.hint).toEqual({ level: expect.any(Number), rung: b.fallback.say });
  });
});

describe('m2 / m5: no agreement word while the failing value is open; secAgo before playback', () => {
  it('"let me run it" turns while failingInput is pending never get "Sure"', () => {
    const r = replayEvidence({ track: 'R', until: 395 });
    expect(r.policy.view().pending).toBe('failingInput');
    for (const at of [401, 411, 421]) {
      const d = r.policy.dispatch({ kind: 'turn', at, heardAt: at - 1, turn: turnOf('let me run it', 'willRun'), facts: NO_FACTS, brain: null });
      expect(d.say ?? '').not.toMatch(AGREEMENT);
      if (d.say) r.policy.dispatch({ kind: 'spoken', at: at + 1, move: d.move, line: d.say, outcome: 'played' });
    }
  });

  it('a question decided but not yet played was heard 0 s ago', () => {
    const p = begin();
    const d = turnAt(p, 20, 19, turnOf('I keep a window and the last index of each character', 'approach', { approach: OPTIMAL }));
    expect(d.move).toBe('askComplexity');
    const b = p.brief({ at: 26, heardAt: 25, turn: turnOf('so', 'thinking'), facts: NO_FACTS });
    expect(b.pending).toMatchObject({ ask: 'complexity', secAgo: 0 });
  });
});

describe('m7: the encouragement cooldown', () => {
  it('a frustration turn more than 180 s after the last encouragement is encouraged again', () => {
    const r = replayEvidence({ track: 'R' });
    const first = r.turnStep(39);
    expect(first.decision.move).toBe('encourage');
    const at = first.event.at + 181;
    const d = r.policy.dispatch({ kind: 'turn', at, heardAt: at - 1, turn: evidenceTurn(39, 'R', at), facts: NO_FACTS, brain: null });
    expect(d.move).toBe('encourage');
    expect(d.say).not.toBe(first.decision.say);
    expect(r.policy.view().ended).toBe(false);
  });

  it('within 180 s the second frustration turn is routed as usual (no encourage), with or without a brain', () => {
    for (const track of ['S', 'R'] as const) {
      const r = replayEvidence({ track });
      const at = r.turnStep(39).event.at + 60;
      const brain = track === 'S' ? scriptedBrainTurn(39) : null;
      const d = r.policy.dispatch({ kind: 'turn', at, heardAt: at - 1, turn: evidenceTurn(39, track, at), facts: NO_FACTS, brain });
      expect(d.move).not.toBe('encourage');
      expect(d.words).toBe('bank');
    }
  });
});

describe('m3 (lead decision): frustration with a question in the same breath', () => {
  it('an addressed question said in frustration is answered, not only encouraged', () => {
    const r = replayEvidence({ track: 'R', until: 540 });
    const at = 560;
    const base = evidenceTurn(39, 'R', at);
    const text = 'Oh no, this is so frustrating. What is wrong with line 5?';
    const turn: CandidateTurn = { ...base, text, draft: text, info: { ...base.info, text, category: 'codeQuestion' } };
    const facts: CodeFacts = { ...NO_FACTS, lines: [{ line: 5, text: 'dp[value] = 1' }], codeLines: 13 };
    const d = r.policy.dispatch({ kind: 'turn', at, heardAt: at - 1, turn, facts, brain: null });
    expect(d.move).not.toBe('encourage');
    expect(d.say ?? '').toMatch(/line 5/i);
  });
});
