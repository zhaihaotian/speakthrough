// Wave 9, policy package (the owner's spoken retest): decision 1 (a verdict that only repeats the
// safety-net line), 3 (flow questions and "what do you mean?"), 4 (the follow-up listens) and 5 (a
// run that passes is noticed). Each test failed before the change unless it is marked as a guard.

import { describe, expect, it } from 'vitest';
import { CODE_V1, CODE_V2 } from '../fixtures/evidenceCoinChange';
import { FOLLOW_UP_CHECK_IN, NOT_YET, PASS_NOTICED, UP_TO_YOU_MEANT, WORKS_SHORT, followUpHintLine } from './flowLines';
import { PARK_LINES } from './talkLines';
import { replying } from './wave7-kit';
import { REFUSED } from './wave8-kit';
import { DP_INFO, coded, inFollowUp, session9 } from './wave9-kit';

const PARKED = /come back to complexity|complexity later/i;

describe('decision 1: a verdict whose words are the safety-net line has no words of its own', () => {
  /** The plan, the complexity question, a turn that goes on without it: the question is asked twice. */
  function askedTwice(cell: Parameters<typeof session9>[0] = null) {
    const c = session9(cell);
    const plan = c.say({ text: 'I would use dynamic programming with a table of the fewest coins for each amount', cat: 'approach', info: DP_INFO, cell: null });
    expect(plan.d.move).toBe('askComplexity');
    const more = c.say({ text: 'so for every amount we look at each coin value and keep the best one', cat: 'thinking', cell: null });
    expect(more.d.say).toMatch(/complexity\?$/);
    return c;
  }
  const SPOKEN_ANSWER = { text: 'the time would be amount multiply the number of coins and the space would be O of n', cat: 'answer' as const, info: { also: ['complexity' as const], space: 'O(n)' } };

  it('the parking line copied word for word, with both values: the values count, and the reply is a go-ahead', () => {
    const c = askedTwice();
    const a = c.say({
      ...SPOKEN_ANSWER,
      cell: (b) => replying(b.fallback.say, { kind: 'complexity', intent: 'ack', answersPending: true, time: 'O(amount * coins)', space: 'O(amount)' }),
    });
    expect(c.briefs.at(-1)?.fallback.say).toMatch(PARKED);
    expect(a.d.say).not.toMatch(PARKED);
    expect(a.d.words).toBe('bank');
    expect(a.d.move).toBe('goAhead');
    expect(a.d.say).toMatch(/\bgo ahead\b/i);
    expect(c.p.view().complexity.time).not.toBeNull();
  });

  it('guard: the parking line in other words is still the brain\'s own line (decision 1 applies to the exact line only)', () => {
    const c = askedTwice();
    const other = "Let's see it in code, and come back to complexity after.";
    const a = c.say({ ...SPOKEN_ANSWER, cell: () => replying(other, { kind: 'complexity', intent: 'ack', answersPending: true, time: 'O(amount * coins)', space: 'O(amount)' }) });
    expect(a.d.say).toBe(other);
    expect(a.d.words).toBe('brain');
  });

  it('the echo on a turn that answers no complexity question: nothing of the verdict counts (the decision with no brain)', () => {
    const echo = coded((b) => replying(b.fallback.say, { kind: 'willRun', intent: 'ack', time: 'O(1)', space: 'O(1)' }));
    const alone = coded(null);
    const turn = { text: 'let me run it first', cat: 'willRun' as const, gap: 1.2 };
    const a = echo.say(turn);
    const b = alone.say(turn);
    expect(a.d).toEqual(b.d);
    expect(echo.p.view()).toEqual(alone.p.view());
  });

  it('guard: "We\'ll come back to complexity." is never said to an answer that gave both values (layer 1 alone reads both)', () => {
    const c = askedTwice();
    const a = c.say({ ...SPOKEN_ANSWER, info: { also: ['complexity'], time: 'O(n*k)', space: 'O(n)' } });
    expect(a.d.say).not.toMatch(PARKED);
    expect(PARK_LINES).not.toContain(a.d.say);
    expect(a.d.move).toBe('goAhead');
  });
});

describe('decision 3: a question about the interview never gets the "simplest reading" line', () => {
  const FLOW = ['So, do you have another problem?', "what's next", 'what now?', 'are we done?', 'is that all?', 'anything else?', 'should I move on?'];

  for (const text of FLOW) {
    it(`"${text}" while coding: the not-yet line, owed (mustReply), never the clarifier`, () => {
      const c = coded();
      c.wait(c.now() + 3);
      const a = c.say({ text, cat: 'thinking', gap: 1.2 });
      expect(a.brief.mustReply).toBe(true);
      expect(a.d.effects).not.toContain('answerQuestion');
      expect(a.d.say).toBe(NOT_YET);
    });
  }

  it('the question category does not send it to the clarifier either', () => {
    const c = coded();
    const a = c.say({ text: 'So, do you have another problem?', cat: 'question', gap: 1.2 });
    expect(a.d.effects).not.toContain('answerQuestion');
    expect(a.d.say).toBe(NOT_YET);
  });

  it('with a follow-up open: the open question again', () => {
    const c = inFollowUp();
    const a = c.say({ text: 'do you have another question?', cat: 'question', gap: 1.2 });
    expect(a.d.say).toBe('How would you count the number of different combinations of coins that make the amount, instead of the fewest coins?');
    expect(a.d.effects).not.toContain('answerQuestion');
  });

  it('after a follow-up was answered: the next step comes (a follow-up or the self-assessment), not the clarifier', () => {
    const c = inFollowUp();
    const answer = c.say({ text: 'I would keep a table of the number of ways for each amount and add the ways from smaller amounts', cat: 'answer' });
    expect(answer.d.move).toBe('ackFollowUp');
    const a = c.say({ text: 'what now?', cat: 'question', gap: 1.2, quiet: 0.5 });
    expect(['followUp', 'selfAssess']).toContain(a.d.move);
    expect(a.d.effects).not.toContain('answerQuestion');
  });

  it('guard: a question about the problem still goes to the clarifier', () => {
    const c = coded();
    const a = c.say({ text: 'can the amount be zero', cat: 'question', gap: 1.2 });
    expect(a.d.effects).toContain('answerQuestion');
  });

  it('"What do you mean?" after the "simplest reading" line: what it meant, not the same sentence', () => {
    const c = coded();
    const q = c.say({ text: 'is the list of coins sorted', cat: 'question', gap: 1.2 });
    expect(q.d.effects).toContain('answerQuestion');
    const line = "I'd take the simplest reading. What would you assume?";
    c.dispatch({ kind: 'spoken', at: c.now() + 3, move: 'answer', line, outcome: 'played' });
    c.wait(c.now() + 3);
    const a = c.say({ text: 'what do you mean what would I assume', cat: 'clarifyLast', gap: 1.2 });
    expect(a.d.say).toBe(UP_TO_YOU_MEANT);
    expect(a.d.replayRate).toBeNull();
  });

  it('"What do you mean?" after a line with no plainer wording: a paraphrase, never the line again', () => {
    const c = coded();
    c.wait(c.now() + 3);
    const said = c.say({ text: 'okay so now I put the loop here', cat: 'checkIdea', gap: 1.2 });
    expect(said.d.say).not.toBeNull();
    c.wait(c.now() + 3);
    const a = c.say({ text: 'what do you mean', cat: 'clarifyLast', gap: 1.2 });
    expect(a.d.say).not.toBeNull();
    expect(a.d.say).not.toBe(said.d.say);
    expect(a.d.replayRate).toBeNull();
  });

  it('guard: "say that again" (heard as clarifyLast) gets the line again, slower', () => {
    const c = coded();
    c.wait(c.now() + 3);
    const said = c.say({ text: 'okay so now I put the loop here', cat: 'checkIdea', gap: 1.2 });
    c.wait(c.now() + 3);
    const a = c.say({ text: 'sorry, can you say that again', cat: 'clarifyLast', gap: 1.2 });
    expect(a.d.say).toBe(said.d.say);
    expect(a.d.replayRate).not.toBeNull();
  });
});

describe('decision 4: the follow-up listens', () => {
  const HOLD = 'okay so we should count the number of different ways so okay okay so let me think about it';

  it('a hold on the follow-up: no line, not owed, and 60 s of quiet get one check-in, never the acknowledgement', () => {
    const c = inFollowUp();
    const h = c.say({ text: HOLD, cat: 'thinking' });
    expect(h.brief.mustReply).toBe(false);
    expect(h.d.say).toBeNull();
    c.wait(h.close + 60);
    const after = c.since(h.close);
    expect(after.map((l) => l.move)).not.toContain('ackFollowUp');
    expect(after.map((l) => l.say)).toEqual([FOLLOW_UP_CHECK_IN]);
    expect(after[0]?.at).toBeGreaterThanOrEqual(h.close + 44);
    expect(c.p.view().pending).toBe('followUp');
  });

  it('guard: after a go-on to a short turn, 30 s of quiet do not close the follow-up', () => {
    const c = inFollowUp();
    const t = c.say({ text: 'hmm the table would change I guess', cat: 'thinking' });
    c.wait(t.close + 30);
    expect(c.since(t.close - 1).map((l) => l.move)).not.toContain('ackFollowUp');
    expect(c.p.view().pending).toBe('followUp');
  });

  it('"Okay, give me a hint." gets a hint built from the follow-up, not "that\'s enough"', () => {
    const c = inFollowUp();
    const a = c.say({ text: 'Okay, give me a hint.', cat: 'answer', info: { also: ['stuck'] }, gap: 1.2 });
    expect(a.d.move).toBe('hint');
    expect(a.d.say).toMatch(/^Think about what changes in your solution when you count the number of different combinations/);
    expect(c.p.view().pending).toBe('followUp');
  });

  it('a hint request on the other kind of follow-up ("What if …") gets its own sentence', () => {
    const c = inFollowUp(null, 3);
    const a = c.say({ text: 'can I get a hint', cat: 'question', gap: 1.2 });
    expect(a.d.move).toBe('hint');
    expect(a.d.say).toMatch(/^Think about which work your solution would repeat if I asked for many different amounts/);
  });

  it('"I\'m stuck" is not an answer: a hint', () => {
    const c = inFollowUp();
    const a = c.say({ text: "I'm stuck", cat: 'stuck', gap: 1.2 });
    expect(a.d.move).toBe('hint');
  });

  it('guard: "I don\'t know" keeps the leave line', () => {
    const c = inFollowUp();
    const a = c.say({ text: "I don't know", cat: 'stuck', gap: 1.2 });
    expect(a.d.move).toBe('ack');
    expect(c.p.view().pending).toBeNull();
  });

  it('a short answer does not close it; one with eight words of content does', () => {
    const c = inFollowUp();
    const short = c.say({ text: 'use a different table', cat: 'answer' });
    expect(short.d.move).not.toBe('ackFollowUp');
    expect(c.p.view().pending).toBe('followUp');
    const full = c.say({ text: 'the table would hold the number of ways for each amount instead of the fewest coins', cat: 'thinking' });
    expect(full.d.move).toBe('ackFollowUp');
  });

  it('guard (the new verdict path): accepted words that say the turn answers it close the follow-up, and the next step follows', () => {
    const c = inFollowUp();
    const a = c.say({ text: 'add up the ways', cat: 'answer', cell: () => replying('Right, adding up the ways works.', { intent: 'ack', answersPending: true }) });
    expect(a.d.words).toBe('brain');
    expect(c.p.view().pending).toBeNull();
    c.wait(c.now() + 8);
    expect(['followUp', 'selfAssess']).toContain(c.last()?.move);
  });

  for (const [name, cell] of REFUSED) {
    it(`wave-8 rule, ${name}: the hold and the hint request decide as with no brain`, () => {
      const a = inFollowUp(cell);
      const b = inFollowUp(null);
      for (const turn of [{ text: HOLD, cat: 'thinking' as const }, { text: 'Okay, give me a hint.', cat: 'answer' as const, gap: 1.2 }]) {
        expect(a.say(turn).d).toEqual(b.say(turn).d);
      }
      expect(a.p.view()).toEqual(b.p.view());
    });
  }

  it('the hint comes from the follow-up\'s data, its own hint first', () => {
    expect(followUpHintLine({ kind: 'variant', ask: 'How would you find the longest path, instead of the shortest?', goodAnswer: '' }))
      .toBe('Think about what changes in your solution when you find the longest path instead of the shortest.');
    expect(followUpHintLine({ kind: 'constraint', ask: 'Suppose the grid can have walls. How does the solution change?', goodAnswer: '' }))
      .toBe('Think about which step of your solution stops working if the grid can have walls.');
    const own = { kind: 'scale' as const, ask: 'What if the input is huge?', goodAnswer: '', hint: 'Think about what you could compute once.' };
    expect(followUpHintLine(own)).toBe('Think about what you could compute once.');
  });
});

describe('decision 5: a run that passes is noticed', () => {
  it('a passing run and 8 s of quiet with no "I\'m done": the line, once per code version', () => {
    const c = coded();
    const run = c.run(true);
    expect(run.say).toBeNull();
    const at = c.now();
    c.wait(at + 7);
    expect(c.since(at).map((l) => l.say)).not.toContain(PASS_NOTICED);
    c.wait(at + 30);
    expect(c.since(at).map((l) => l.say)).toEqual([PASS_NOTICED]);
    // Another passing run of the same code: nothing more.
    c.run(true);
    c.wait(c.now() + 20);
    expect(c.lines.filter((l) => l.say === PASS_NOTICED)).toHaveLength(1);
    // Something else said in between, then new code and a passing run: once more.
    c.say({ text: "what's next", cat: 'question', gap: 1.2 });
    c.setCode(`${CODE_V2}\n`);
    c.run(true);
    c.wait(c.now() + 20);
    expect(c.lines.filter((l) => l.say === PASS_NOTICED)).toHaveLength(2);
  });

  it('guard: not while the candidate is speaking, not after "I\'m done", not for a failing run', () => {
    const open = coded();
    open.run(true);
    open.dispatch({ kind: 'floor', at: open.now() + 0.5, open: true });
    open.wait(open.now() + 20);
    expect(open.lines.map((l) => l.say)).not.toContain(PASS_NOTICED);

    const done = coded();
    done.run(true);
    done.submit();
    done.wait(done.now() + 20);
    expect(done.lines.map((l) => l.say)).not.toContain(PASS_NOTICED);

    const failing = coded();
    failing.setCode(CODE_V1);
    failing.run(false);
    failing.wait(failing.now() + 20);
    expect(failing.lines.map((l) => l.say)).not.toContain(PASS_NOTICED);
  });

  it('"It works" while coding before any passing run: the shorter line, and no submission', () => {
    const c = coded();
    c.wait(c.now() + 3);
    for (const [text, cat] of [['okay I think it works', 'thinking'], ["I think that's it", 'done'], ['that should be it', 'done'], ['it runs correctly', 'thinking']] as const) {
      const a = c.say({ text, cat, gap: 1.2 });
      expect(a.d.effects).not.toContain('judge');
      expect([WORKS_SHORT, 'Okay, go on.', 'Mm-hm. Keep going.', 'Okay. Take your time.']).toContain(a.d.say);
    }
    expect(c.lines.map((l) => l.say)).toContain(WORKS_SHORT);
  });

  it('"It works" after a passing run that was not pointed out yet: the full line', () => {
    const c = coded();
    c.run(true);
    const a = c.say({ text: 'okay it works', cat: 'thinking', gap: 1.2, quiet: 0.5 });
    expect(a.d.say).toBe(PASS_NOTICED);
  });

  it('guard: "I\'m done" still submits', () => {
    const c = coded();
    const [done] = c.submit();
    expect(done?.effects).toContain('judge');
  });
});
