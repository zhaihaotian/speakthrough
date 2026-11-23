// SPEC 4.1 / 4.3: what the interviewer does with an approach, a complexity and the start of coding.

import { describe, expect, it } from 'vitest';
import { BRUTE, OPTIMAL, begin, initWith, judged, play, problemWith, review, said, spoken, typed } from './testkit';

const COLLABORATIVE = initWith({ strictness: 'collaborative' });

describe('starting to code without an approach', () => {
  it('strict: asks for the approach first, once', () => {
    const p = begin();
    const d = p.dispatch(said(30, 'startCoding'));
    expect(d).toMatchObject({ move: 'askApproachFirst', say: 'Before you code, can you walk me through your approach?', tag: 'starting to code' });
    expect(p.view().pending).toBe('approach');
    // They type anyway: the interviewer does not nag.
    expect(play(p, [typed(40), said(45, 'startCoding'), typed(60, 12, 400)]).map((x) => x.move)).toEqual(['silent', 'silent', 'silent']);
  });

  it('strict: the same rule fires on the first real code, not on a stray keystroke', () => {
    const p = begin();
    expect(p.dispatch({ kind: 'codeChanged', at: 20, lines: 2, chars: 60 }).move).toBe('silent');
    expect(p.view().phase).toBe('discussing');
    expect(p.dispatch(typed(30)).move).toBe('askApproachFirst');
    expect(p.view().phase).toBe('coding');
  });

  it('collaborative: lets them run, and the approach item stays uncovered', () => {
    const p = begin(COLLABORATIVE);
    expect(play(p, [said(30, 'startCoding'), typed(40)]).map((d) => d.move)).toEqual(['silent', 'silent']);
    expect(p.view().checklist.approach).toBeUndefined();
  });

  it('the approach given after being asked is covered as prompted, and gets its go-ahead', () => {
    const p = begin();
    p.dispatch(typed(30));
    const d = p.dispatch(said(40, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }));
    expect(d.move).toBe('goAhead');
    expect(d.checks.find((c) => c.item === 'approach')?.state).toMatchObject({ by: 'interviewer', detail: 'sliding window with last-seen indexes · when asked' });
  });

  it('once an approach is agreed, "let me code it" gets the go-ahead only if it was not given yet', () => {
    const p = begin();
    expect(p.dispatch(said(30, 'approach', { approach: OPTIMAL, time: 'O(n)' })).move).toBe('goAhead');
    expect(p.dispatch(said(40, 'startCoding')).move).toBe('silent');
  });
});

describe('an optimal approach', () => {
  it('without complexity: asks for it, then gives the go-ahead, and never asks again after the tests pass', () => {
    const p = begin();
    const asked = p.dispatch(said(60, 'approach', { approach: OPTIMAL }));
    expect(asked).toMatchObject({ move: 'askComplexity', say: 'What would be the time and space complexity?', tag: 'approach · optimal' });
    expect(p.view().pending).toBe('complexity');
    const answered = p.dispatch(said(70, 'complexity', { time: 'O(n)', space: 'O(k)' }));
    expect(answered).toMatchObject({ move: 'goAhead', say: 'Sounds good. Go ahead and code it.' });
    expect(answered.checks[0]?.state).toMatchObject({ by: 'interviewer', detail: 'O(n) time, O(k) space · when asked' });

    const rest = play(p, [
      typed(100), said(200, 'tracing'), said(210, 'done'), judged(211), { kind: 'reviewed', at: 214, review: review() },
    ]);
    expect(rest.map((d) => d.move)).toEqual(['silent', 'silent', 'silent', 'silent', 'followUp']);
  });

  it('with only the time complexity: go ahead now, ask for the space after the tests pass', () => {
    const p = begin();
    expect(p.dispatch(said(60, 'approach', { approach: OPTIMAL, time: 'O(n)' })).move).toBe('goAhead');
    const d = play(p, [typed(100), said(200, 'tracing'), said(210, 'done'), judged(211)]).at(-1);
    expect(d).toMatchObject({ move: 'askComplexity', say: 'Good. And the space complexity?', effects: ['review'] });
    expect(p.view().pending).toBe('spaceComplexity');
  });

  it('complexity question skipped by "let me start coding": asked once more after the tests pass, both parts', () => {
    const p = begin();
    p.dispatch(said(60, 'approach', { approach: OPTIMAL }));
    expect(p.dispatch(said(70, 'startCoding'))).toMatchObject({ move: 'goAhead', say: 'Sure, go ahead.' });
    const d = play(p, [typed(100), { kind: 'run', at: 200, ok: true }, { kind: 'doneButton', at: 210 }, judged(211)]).at(-1);
    expect(d).toMatchObject({ move: 'askComplexity', say: "Good. What's the time and space complexity?" });
    expect(p.dispatch(said(220, 'answer', { time: 'O(n)', space: 'O(k)' })).move).toBe('silent');
    expect(p.dispatch({ kind: 'reviewed', at: 222, review: review() }).move).toBe('followUp');
  });

  it('a second optimal variant does not earn a second go-ahead', () => {
    const p = begin();
    p.dispatch(said(60, 'approach', { approach: OPTIMAL, time: 'O(n)' }));
    const again = p.dispatch(said(70, 'approach', { approach: { id: 'window-set', quality: 'optimal' } }));
    expect(again.move).toBe('silent');
    expect(p.view().checklist.approach?.detail).toBe('sliding window with last-seen indexes · you went straight to it');
  });
});

describe('a brute-force approach', () => {
  it('asks the complexity, then "Can you do better?", and never asks for it to be coded', () => {
    const p = begin();
    const decisions = play(p, [
      said(60, 'approach', { approach: BRUTE }),
      said(70, 'complexity', { time: 'O(n^2)' }),
      said(80, 'approach', { approach: BRUTE }),
      said(90, 'startCoding'),
    ]);
    expect(decisions.map((d) => d.move)).toEqual(['askComplexity', 'pushOptimize', 'silent', 'goAhead']);
    expect(spoken(decisions)).toEqual([
      'What would be the time and space complexity?', 'That works. Can you do better?', 'Sure, go ahead.',
    ]);
    expect(p.view().checklist.approach).toMatchObject({ by: 'candidate', detail: 'brute force' });
  });

  it('a reply to the push with no new idea gets room to think, not a second push', () => {
    const p = begin();
    p.dispatch(said(60, 'approach', { approach: BRUTE, time: 'O(n^2)' }));
    expect(p.dispatch(said(70, 'thinking')).move).toBe('silent');
    expect(p.dispatch(said(75, 'answer'))).toMatchObject({ move: 'ack', say: 'Okay, take your time.' });
    expect(p.dispatch(said(80, 'answer')).move).toBe('silent');
  });

  it('a better idea after the push is handled like any optimal approach; the old O(n²) is not held against it', () => {
    const p = begin();
    p.dispatch(said(60, 'approach', { approach: BRUTE, time: 'O(n^2)' }));
    const d = p.dispatch(said(90, 'approach', { approach: OPTIMAL }));
    expect(d).toMatchObject({ move: 'askComplexity', say: 'What would be the time and space complexity?' });
    expect(p.view().complexity).toEqual({ time: null, space: null });
    expect(p.dispatch(said(100, 'answer', { time: 'O(n)', space: 'O(k)' })).move).toBe('goAhead');
    expect(p.view().checklist.approach?.detail).toBe('brute force → sliding window with last-seen indexes');
  });

  it('a second weak approach is pushed with the wasted work named; after two pushes the interviewer settles', () => {
    const problem = problemWith((notes) => {
      notes.approaches.push({
        id: 'sort-first', name: 'sorting first', summary: 'Sort, then scan.', time: 'O(n log n)', space: 'O(n)',
        tier: 'better', keywords: ['sort'], nudge: 'You sort the whole input first. Do you need the order?',
      });
    });
    const p = begin(initWith({}, {}, problem));
    const decisions = play(p, [
      said(60, 'approach', { approach: BRUTE, time: 'O(n^2)' }),
      said(90, 'approach', { approach: { id: 'sort-first', quality: 'better' }, time: 'O(n log n)' }),
      said(120, 'approach', { approach: { id: null, quality: 'better' } }),
    ]);
    expect(decisions.map((d) => d.move)).toEqual(['pushOptimize', 'pushOptimize', 'goAhead']);
    expect(decisions[1]).toMatchObject({ say: 'That works too. You sort the whole input first. Do you need the order?', tag: 'approach · can be improved' });
  });

  it('under the 15-minute checkpoint it is accepted instead of pushed', () => {
    const p = begin();
    const d = p.dispatch(said(2700 - 800, 'approach', { approach: BRUTE }));
    expect(d).toMatchObject({ move: 'goAhead', say: 'Sounds good. Go ahead and code it.' });
  });

  it('while they are already coding, approach talk is narration: silence, but the approach is updated', () => {
    const p = begin();
    play(p, [said(60, 'approach', { approach: BRUTE, time: 'O(n^2)' }), said(70, 'startCoding'), typed(100)]);
    const d = p.dispatch(said(150, 'approach', { approach: OPTIMAL }));
    expect(d.move).toBe('silent');
    expect(p.view().approach).toEqual(OPTIMAL);
    expect(d.checks.find((c) => c.item === 'approach')?.state.detail).toBe('brute force → sliding window with last-seen indexes');
  });
});

describe('an approach that does not hold up', () => {
  it('asks for a walkthrough with the example, then hints; it never says "wrong" and covers nothing', () => {
    const p = begin();
    const decisions = play(p, [
      said(60, 'approach', { approach: { id: null, quality: 'wrong' } }),
      said(90, 'tracing'),
      said(120, 'approach', { approach: { id: null, quality: 'wrong' } }),
    ]);
    expect(decisions.map((d) => d.move)).toEqual(['askWalkthrough', 'silent', 'hint']);
    expect(decisions[0]).toMatchObject({ say: 'Can you walk me through that with the example?', tag: 'approach' });
    expect(decisions[2]).toMatchObject({ hintLevel: 2, rephrase: 'hint' });
    for (const d of decisions) expect(`${d.say} ${d.tag}`).not.toMatch(/wrong/i);
    expect(p.view().approach).toBeNull();
    expect(p.view().checklist.approach).toBeUndefined();
  });

  it('unclear: asks for the walkthrough once, then listens', () => {
    const p = begin();
    const decisions = play(p, [
      said(60, 'approach', { approach: { id: null, quality: 'unclear' } }),
      said(90, 'approach', { approach: null }),
      said(100, 'startCoding'),
    ]);
    expect(decisions.map((d) => d.move)).toEqual(['askWalkthrough', 'silent', 'silent']);
  });
});

describe('a complexity that contradicts the approach', () => {
  it('is questioned once per claim, then the go-ahead follows whatever they answer', () => {
    const p = begin();
    const challenged = p.dispatch(said(60, 'approach', { approach: OPTIMAL, time: 'O(n^2)', space: 'O(k)' }));
    expect(challenged).toMatchObject({
      move: 'challengeComplexity', say: 'Are you sure about the time complexity? Walk me through how you got that.',
    });
    expect(p.view().pending).toBe('confirmComplexity');
    // They insist: no second challenge for the same claim.
    expect(p.dispatch(said(80, 'answer', { time: 'O(n^2)' })).move).toBe('goAhead');
  });

  it('a corrected claim is recorded as prompted', () => {
    const p = begin();
    p.dispatch(said(60, 'approach', { approach: OPTIMAL, time: 'O(n^2)', space: 'O(k)' }));
    const d = p.dispatch(said(80, 'complexity', { time: 'O(n)' }));
    expect(d.move).toBe('goAhead');
    expect(p.view().checklist.complexity).toMatchObject({ by: 'interviewer', detail: 'O(n) time, O(k) space · time asked by the interviewer' });
  });

  it('questions the space too, but not a different name for the same growth', () => {
    const p = begin();
    const d = p.dispatch(said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(1)' }));
    expect(d.say).toBe('Are you sure about the space complexity? Walk me through how you got that.');
    const q = begin();
    expect(q.dispatch(said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(n)' })).move).toBe('goAhead');
  });

  it('a lone complexity statement is recorded silently when nothing waits on it', () => {
    const p = begin();
    const d = p.dispatch(said(60, 'complexity', { time: 'O(n)' }));
    expect(d).toMatchObject({ move: 'silent', tag: 'complexity' });
    expect(d.checks[0]?.state.detail).toBe('O(n) time · you said it · space still missing');
  });
});
