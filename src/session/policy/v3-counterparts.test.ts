// The v0.3 'turn' path for the situations whose iteration-1 tests encode the behaviour the owner
// hated. The iteration-1 tests stay as they are (the 'utterance' path keeps its behaviour); these
// pin what the v0.3 path does instead:
//   research.test.ts "while the candidate codes, the interviewer hardly speaks"
//   before-coding.test.ts "approach talk while coding is narration"
//   fixtures/scenarioB.ts step ⑫ (the trace of the failing input met with silence)
//   replies.test.ts "an approach described before the request was heard settles it"
//   after-done.test.ts step 3 ("what does your code return" on a crash)

import { describe, expect, it } from 'vitest';
import type { CodeFacts, Decision, PolicyEvent } from '@/contracts';
import { SUMMARY_V1 } from '../fixtures/evidenceCoinChange';
import { ABBA, begin, failing, OPTIMAL, said, turnOf, typed } from './testkit';

const FACTS: CodeFacts = { lines: [], missingLines: [], syntax: { ok: true, line: null, message: null }, codeLines: 9, changedSinceJudge: false };

function v3() {
  const p = begin();
  p.dispatch({ kind: 'floor', at: 1, open: false });
  const turn = (at: number, text: string, category: Parameters<typeof turnOf>[1], extra: Parameters<typeof turnOf>[2] = {}): Decision =>
    p.dispatch({ kind: 'turn', at, heardAt: at - 1, turn: turnOf(text, category, extra), facts: FACTS, brain: null });
  const played = (at: number, d: Decision): void => {
    p.dispatch({ kind: 'spoken', at, move: d.move, line: d.say ?? '', outcome: 'played' });
  };
  return { p, turn, played, send: (e: PolicyEvent) => p.dispatch(e) };
}

describe('v0.3 counterparts of the iteration-1 tests', () => {
  it('while coding, thinking aloud stays unanswered, but a question about the code is answered from the facts', () => {
    const { send, turn } = v3();
    send(said(20, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }));
    send(typed(60));
    for (const [at, text] of [[100, 'now the loop over s'], [130, 'and I move the left side here']] as const) {
      expect(turn(at, text, 'thinking').move).toBe('silent');
    }
    expect(turn(160, 'wait, is line 3 right?', 'codeQuestion').move).toBe('answerCode');
  });

  it('approach talk while coding ticks the approach when none was agreed, and stays quiet', () => {
    const { p, send, turn } = v3();
    send(said(10, 'thinking'));
    send(typed(60, 3, 70));
    const d = turn(90, 'I keep the last index of each character', 'approach', { approach: OPTIMAL });
    expect(p.view().checklist.approach).toBeDefined();
    expect(d.say ?? '').not.toMatch(/walk me through/i);
  });

  it('a trace of the failing input in reply to the question gets words (it was silence)', () => {
    const { p, send, turn, played } = v3();
    send(said(20, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }));
    send(typed(60));
    send({ kind: 'run', at: 80, ok: true });
    send({ kind: 'doneButton', at: 100 });
    const asked = send(failing(101, ABBA));
    played(105, asked);
    const d = turn(120, 'At the last a, left jumps back. It returns 3, but the answer is 2.', 'tracing', { edgeIds: ['left-backwards'] });
    expect(d.move).toBe('probe');
    expect(d.say).toMatch(/"abba"/);
    expect(d.say).not.toMatch(/\b(yes|right|correct|exactly|wrong)\b/i);
    expect(p.view().checklist.verify?.detail).toContain('traced "abba" when asked');
  });

  it('words finished before askApproachFirst finished playing settle nothing as an answer to it', () => {
    const { p, send } = v3();
    const ask = send(typed(30));
    expect(ask).toMatchObject({ move: 'askApproachFirst', unprompted: true });
    send({ kind: 'spoken', at: 36, move: ask.move, line: ask.say ?? '', outcome: 'played' });
    const brief = p.brief({ at: 37, heardAt: 34, turn: turnOf('I keep the last index', 'approach', { approach: OPTIMAL }), facts: FACTS });
    expect(brief.answersPending).toBe(false);
    expect(p.brief({ at: 40, heardAt: 38, turn: turnOf('I keep the last index', 'approach', { approach: OPTIMAL }), facts: FACTS }).answersPending).toBe(true);
  });

  it('after the judge a crash is named (input, exception, line); a wrong value keeps the iteration-1 ladder', () => {
    const { send } = v3();
    send(said(20, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }));
    send(typed(60));
    send({ kind: 'run', at: 80, ok: true });
    send({ kind: 'doneButton', at: 100 });
    const crash = send({ kind: 'judged', at: 101, version: 1, result: SUMMARY_V1 });
    expect(crash).toMatchObject({ move: 'askFailingInput', rephrase: 'none' });
    // Wave 4 (ACC-m5): two sentences at most.
    expect(crash.say).toBe("Let's try coins = [2], amount = 3: your code raises an IndexError on line 10 there. Can you see why?");
    const other = v3();
    other.send(said(20, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }));
    other.send(typed(60));
    other.send({ kind: 'run', at: 80, ok: true });
    other.send({ kind: 'doneButton', at: 100 });
    expect(other.send(failing(101, ABBA)).say).toBe('Let\'s try one input. What does your code return for "abba"?');
  });

  it('the judged result is kept in the view after the question (iteration 1 dropped it)', () => {
    const { p, send } = v3();
    send(said(20, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }));
    send(typed(60));
    send({ kind: 'run', at: 80, ok: true });
    send({ kind: 'doneButton', at: 100 });
    send({ kind: 'judged', at: 101, version: 1, result: SUMMARY_V1 });
    expect(p.view().lastJudge).toEqual({ version: 1, at: 101, summary: SUMMARY_V1 });
    send(typed(150, 10, 330));
    expect(p.view().lastJudge?.version).toBe(1);
  });
});
