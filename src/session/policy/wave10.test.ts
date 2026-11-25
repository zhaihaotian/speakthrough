// Wave 10 (the owner: "there should be no rule-based reply"). Decision 1 and 2: with
// `rulesMaySpeak: false` layer 1 never words a reaction; with no usable model words the decision is
// `unanswered` and the state is exactly as before the event. Decision 5: the follow-up is closed by
// the model's reading only when it answers it; `comesNext`; the passing-run line; and the review's
// items about layer 1's own lines (B1, B2, M2; the review ran them in Private mode, removed in wave 11) that were cheap. Phrases are generic, not the retest's.

import { describe, expect, it } from 'vitest';
import type { Decision } from '@/contracts';
import { NOT_YET, PASS_NOTICED } from './flowLines';
import { REFUSED, LONG_60 } from './wave8-kit';
import type { Cell } from './wave8-kit';
import { replying, silent } from './wave7-kit';
import { DP_INFO } from './wave9-kit';
import { coded10, inFollowUp10, session10 } from './wave10-kit';

const QUESTION = { text: 'can the amount be zero', cat: 'question', gap: 1.2 } as const;
const ANSWER_ZERO: Cell = () => replying('The amount can be zero; then the answer is zero coins.', { kind: 'question', intent: 'answer' });
const SILENT: Cell = () => silent('approach');

function expectUnanswered(d: Decision): void {
  expect(d.unanswered).toBe(true);
  expect(d.say).toBeNull();
  expect(d.move).toBe('silent');
  expect(d.effects).toEqual([]);
  expect(d.checks).toEqual([]);
}

describe('decision 2: no usable model words in hybrid mode → unanswered, the state as before', () => {
  it('a question with no verdict: unanswered, nothing said, the state deep-equal to before the event', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    const r = c.say({ ...QUESTION, hybrid: true, cells: [null] });
    expectUnanswered(r.d);
    expect(r.attempts[0]?.after).toEqual(r.attempts[0]?.before);
  });

  it('words a guard refuses (60 words): unanswered, the state deep-equal to before', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    const r = c.say({ ...QUESTION, hybrid: true, cells: [() => replying(LONG_60, { intent: 'ack' })] });
    expectUnanswered(r.d);
    expect(r.attempts[0]?.after).toEqual(r.attempts[0]?.before);
  });

  it('the same turn dispatched again with usable words: those words are said, as if the first attempt never happened', () => {
    const twice = coded10(false);
    const once = coded10(false);
    for (const c of [twice, once]) c.wait(c.now() + 3);
    const a = twice.say({ ...QUESTION, hybrid: true, cells: [null, ANSWER_ZERO] });
    const b = once.say({ ...QUESTION, hybrid: true, cells: [ANSWER_ZERO] });
    expect(a.attempts).toHaveLength(2);
    expect(a.d.words).toBe('brain');
    expect(a.d).toEqual(b.d);
    expect(twice.p.view()).toEqual(once.p.view());
  });

  it('the hybrid counterpart of the wave-8 matrix: every silent or refused cell on a reaction is unanswered, never a bank line', () => {
    for (const [name, cell] of REFUSED) {
      const c = coded10(false);
      c.wait(c.now() + 3);
      const r = c.say({ ...QUESTION, hybrid: true, cells: [cell] });
      expect(r.d.unanswered, name).toBe(true);
      expect(r.attempts[0]?.after, name).toEqual(r.attempts[0]?.before);
    }
  });

  it('guard: where layer 1 alone is silent (thinking aloud while coding), the silent decision is made as today', () => {
    const hybrid = coded10(false);
    const own = coded10(false);
    const turn = { text: 'okay so now I need a loop over the coins here', cat: 'thinking' } as const;
    const h = hybrid.say({ ...turn, hybrid: true, cells: [null] });
    const p = own.say({ ...turn, cells: [null] });
    expect(h.d.unanswered).toBeUndefined();
    expect(h.d).toEqual(p.d);
    expect(hybrid.p.view()).toEqual(own.p.view());
  });

  it('guard: with rulesMaySpeak absent (no model engine) it still says layer 1\'s line', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    const r = c.say({ ...QUESTION, cells: [null] });
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d.effects).toContain('answerQuestion');
  });
});

describe('decision 1: the lines that are not a reaction keep today\'s behaviour in hybrid mode', () => {
  it('"I\'m done" goes to the judge', () => {
    const c = coded10(false);
    const r = c.say({ text: "I think I'm done", cat: 'done', gap: 1.2, hybrid: true, cells: [null] });
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d.effects).toContain('judge');
  });

  it('"can you repeat that" replays the last line; "say that again" replays it slower', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    const repeat = c.say({ text: 'sorry can you repeat that', cat: 'repeat', gap: 1.2, hybrid: true, cells: [null] });
    expect(repeat.d.unanswered).toBeUndefined();
    expect(repeat.d.move).toBe('repeat');
    c.wait(c.now() + 3);
    const again = c.say({ text: 'sorry, can you say that again', cat: 'clarifyLast', gap: 1.2, hybrid: true, cells: [null] });
    expect(again.d.unanswered).toBeUndefined();
    expect(again.d.replayRate).not.toBeNull();
  });

  it('a mandatory line (the follow-up asked after the last one was answered) is said by layer 1', () => {
    const c = inFollowUp10(false);
    c.say({ text: 'I would keep a table of the number of ways for each amount and add the ways from smaller amounts', cat: 'answer' });
    const r = c.say({ text: 'what now?', cat: 'question', gap: 1.2, quiet: 0.5, hybrid: true, cells: [null] });
    expect(r.brief.mandatory).toBe(true);
    expect(r.d.unanswered).toBeUndefined();
    expect(['followUp', 'selfAssess']).toContain(r.d.move);
  });

  it('the lead\'s addition 1: the follow-up acknowledgement is a reaction, never mandatory; with no words it is unanswered', () => {
    const c = inFollowUp10(false);
    const r = c.say({
      text: 'I would keep a table of the number of ways for each amount and add the ways from smaller amounts',
      cat: 'answer', hybrid: true, cells: [null],
    });
    expect(r.brief.fallback.move).toBe('ackFollowUp');
    expect(r.brief.mandatory).toBe(false);
    expect(r.d.unanswered).toBe(true);
    expect(c.p.view().pending).toBe('followUp');
  });

  it('the lead\'s addition 1: a hint request or "I\'m stuck" on the follow-up never has a mandatory brief with the acknowledgement', () => {
    for (const [text, cat] of [['okay, give me a hint', 'answer'], ["I'm stuck", 'stuck'], ['could I get a hint please', 'question']] as const) {
      const c = inFollowUp10(false);
      const r = c.say({ text, cat, info: { also: ['stuck'] }, gap: 1.2 });
      expect(r.brief.mandatory, text).toBe(false);
      expect(r.brief.fallback.move, text).not.toBe('ackFollowUp');
    }
  });
});

describe('decision 2: a silent verdict where layer 1 alone would speak', () => {
  it('silent once: unanswered; silent again on the same turn with no reply owed: the silence stands, with layer 1\'s reading', () => {
    const c = session10({ hybrid: false });
    c.say({ text: 'are the coin values sorted', cat: 'question', gap: 1.2 });
    c.wait(c.now() + 4);
    const r = c.say({ text: 'I would use dynamic programming with a table of the fewest coins for each amount', cat: 'approach', info: DP_INFO, hybrid: true, cells: [SILENT, SILENT] });
    expect(r.brief.mustReply).toBe(false);
    expect(r.attempts).toHaveLength(2);
    expect(r.attempts[0]?.d.unanswered).toBe(true);
    expect(r.attempts[0]?.after).toEqual(r.attempts[0]?.before);
    const second = r.attempts[1]?.d as Decision;
    expect(second.unanswered).toBeUndefined();
    expect(second.say).toBeNull();
    expect(second.move).toBe('silent');
    expect(second.effects).toEqual([]);
    // Layer 1's reading counts: the plan is on record; the question its line would have asked is not open.
    expect(c.p.view().checklist.approach).toBeDefined();
    expect(c.p.view().pending).toBeNull();
    // And nothing comes out of it later: no complexity question into the silence.
    const at = c.now();
    c.wait(at + 15);
    expect(c.since(at)).toEqual([]);
  });

  it('silent twice on a turn that is owed a reply (a question): unanswered both times', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    const r = c.say({ ...QUESTION, hybrid: true, cells: [SILENT, SILENT] });
    expect(r.attempts.map((a) => a.d.unanswered)).toEqual([true, true]);
    expect(r.attempts[1]?.after).toEqual(r.attempts[0]?.before);
  });

  it('guard: one silent verdict on another turn does not count as the second reading of this one', () => {
    const c = session10({ hybrid: false });
    c.say({ text: 'are the coin values sorted', cat: 'question', gap: 1.2 });
    c.wait(c.now() + 4);
    c.say({ text: 'so we have coins and an amount', cat: 'approach', hybrid: true, cells: [SILENT] });
    const r = c.say({ text: 'I would use dynamic programming with a table of the fewest coins for each amount', cat: 'approach', info: DP_INFO, hybrid: true, cells: [SILENT] });
    expect(r.d.unanswered).toBe(true);
  });
});

describe('decision 2: words equal to the safety-net line are the model\'s own in hybrid mode', () => {
  it('the fallback line word for word is said as the model\'s words (words: brain)', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    const echo: Cell = (b) => replying(b.fallback.say, { kind: 'willRun', intent: 'ack' });
    const r = c.say({ text: "okay I'll run the tests then", cat: 'willRun', gap: 1.2, hybrid: true, cells: [echo] });
    expect(r.brief.fallback.say).not.toBeNull();
    expect(r.d.say).toBe(r.brief.fallback.say);
    expect(r.d.words).toBe('brain');
  });

  it('guard: with rulesMaySpeak absent it is still layer 1\'s line (words: bank)', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    const echo: Cell = (b) => replying(b.fallback.say, { kind: 'willRun', intent: 'ack' });
    const r = c.say({ text: "okay I'll run the tests then", cat: 'willRun', gap: 1.2, cells: [echo] });
    expect(r.d.words).toBe('bank');
  });
});

describe('decision 5: a flow question never runs the clarification effect', () => {
  it('hybrid, no words: unanswered, no answerQuestion', () => {
    const c = coded10(false);
    const r = c.say({ text: 'is there another problem after this one?', cat: 'question', gap: 1.2, hybrid: true, cells: [null] });
    expect(r.d.unanswered).toBe(true);
    expect(r.d.effects).not.toContain('answerQuestion');
  });

  it('after "I\'m done", the tests running: the model\'s answer is said and the clarifier is not called', () => {
    const c = coded10(false);
    c.say({ text: "I think I'm done", cat: 'done', gap: 1.2 });
    const words: Cell = () => replying('The tests are running now; after that we talk about your solution.', { kind: 'question', intent: 'answer' });
    const r = c.say({ text: "what's next?", cat: 'question', gap: 1.2, hybrid: true, cells: [words] });
    expect(r.d.words).toBe('brain');
    expect(r.d.effects).not.toContain('answerQuestion');
  });

  it('rulesMaySpeak absent (review B2): "are we done?" while the tests run gets a line about the tests, never the clarifier', () => {
    const c = coded10(false);
    c.say({ text: "I think I'm done", cat: 'done', gap: 1.2 });
    const r = c.say({ text: 'are we done?', cat: 'question', gap: 1.2 });
    expect(r.d.effects).not.toContain('answerQuestion');
    expect(r.d.say).toBe('Okay. The tests are still running.');
  });

  it('rulesMaySpeak absent (review B2): more wordings while coding get the not-yet line', () => {
    for (const text of ['is there another problem?', 'am I done?', 'can we go to the next one?', 'so what is the next step?']) {
      const c = coded10(false);
      const r = c.say({ text, cat: 'question', gap: 1.2 });
      expect(r.d.effects, text).not.toContain('answerQuestion');
      expect(r.d.say, text).toBe(NOT_YET);
    }
  });

  it('rulesMaySpeak absent (review M2): "do I need to handle anything else?" is a question about the problem', () => {
    const c = coded10(false);
    const r = c.say({ text: 'do I need to handle anything else?', cat: 'question', gap: 1.2 });
    expect(r.d.say).not.toBe(NOT_YET);
    expect(r.d.effects).toContain('answerQuestion');
  });
});

describe('decision 5: the open follow-up is closed by the model\'s reading only when it answers it', () => {
  const THINKING = 'so we would count the ways for each amount instead of the minimum somehow';

  it('kind thinking with answersPending: the follow-up stays open (review M4)', () => {
    const c = inFollowUp10(false);
    const words: Cell = () => replying('Okay, keep going.', { kind: 'thinking', answersPending: true, intent: 'ack' });
    const r = c.say({ text: THINKING, cat: 'thinking', cells: [words] });
    expect(r.d.words).toBe('brain');
    expect(c.p.view().pending).toBe('followUp');
    const at = c.now();
    c.wait(at + 10);
    expect(c.since(at).map((l) => l.move)).not.toContain('followUp');
  });

  it('a hint request taken as an answer: the follow-up stays open (review B1)', () => {
    const c = inFollowUp10(false);
    const words: Cell = () => replying('Sure. Think about what one entry of the table counts.', { kind: 'answer', answersPending: true, intent: 'ack' });
    c.say({ text: 'okay so the table changes somehow, could you give me a hint', cat: 'answer', cells: [words] });
    expect(c.p.view().pending).toBe('followUp');
  });

  it('guard: an answer with content that the model says answers it closes the follow-up', () => {
    const c = inFollowUp10(false);
    const words: Cell = () => replying('That works.', { kind: 'answer', answersPending: true, intent: 'confirm' });
    const r = c.say({ text: 'we add up the ways instead of taking the minimum', cat: 'answer', cells: [words] });
    expect(r.d.words).toBe('brain');
    expect(c.p.view().pending).toBeNull();
    expect(c.p.view().checklist.followUp).toBeDefined();
  });
});

describe('decision 5: comesNext says what follows from the current state', () => {
  it('while coding: the hidden tests on "I\'m done", the follow-ups, no second problem', () => {
    const c = coded10(false);
    const r = c.say({ text: 'okay so now I need a loop over the coins here', cat: 'thinking' });
    expect(r.brief.comesNext).toMatch(/done/);
    expect(r.brief.comesNext).toMatch(/hidden tests/);
    expect(r.brief.comesNext).toMatch(/2 follow-up questions/);
    expect(r.brief.comesNext).toMatch(/no second problem/);
  });

  it('while the tests run, on an open follow-up, and in the wrap-up', () => {
    const c = coded10(false);
    c.say({ text: "I think I'm done", cat: 'done', gap: 1.2 });
    expect(c.say({ text: 'okay', cat: 'thinking' }).brief.comesNext).toMatch(/checking their code now/);
    const f = inFollowUp10(false);
    const open = f.say({ text: 'hmm let me think', cat: 'thinking' }).brief.comesNext ?? '';
    expect(open).toMatch(/After this follow-up question, up to 1 follow-up question more/);
    expect(open).toMatch(/no second problem/);
    f.say({ text: "I don't know", cat: 'stuck' });
    f.wait(f.now() + 6);
    if (f.p.view().phase === 'followUp') f.askFollowUp(1);
    f.say({ text: "I don't know", cat: 'stuck' });
    f.wait(f.now() + 6);
    expect(f.p.view().phase).toBe('wrapUp');
    expect(f.say({ text: 'hmm', cat: 'thinking' }).brief.comesNext).toMatch(/wrap-up/);
  });
});

describe('review M3: the passing-run line is not said after another line or over an open question', () => {
  it('a line said since the passing run: the pass line does not follow into the silence', () => {
    const c = coded10(false);
    c.run(true);
    c.say({ text: 'how much time do I have left', cat: 'timeAsk', gap: 1.2, quiet: 0.5 });
    const at = c.now();
    c.wait(at + 30);
    expect(c.since(at).map((l) => l.say)).not.toContain(PASS_NOTICED);
  });

  it('a flow question after a passing run gets the pass line, not "not yet" followed by it', () => {
    const c = coded10(false);
    c.run(true);
    const r = c.say({ text: 'is there another problem?', cat: 'question', gap: 1.2, quiet: 0.5 });
    expect(r.d.say).toBe(PASS_NOTICED);
    const at = c.now();
    c.wait(at + 30);
    expect(c.since(at)).toEqual([]);
  });
});

describe('review B1 with rulesMaySpeak absent: hint requests and holds on the open follow-up', () => {
  it.each([
    ["I don't know, can you give me a hint?", 'stuck'],
    ['Can you give me a clue?', 'question'],
    ['so I think the table changes somehow but I do not see how exactly, could you give me a hint', 'answer'],
  ] as const)('"%s" (%s) gets the follow-up hint', (text, cat) => {
    const c = inFollowUp10(false);
    const r = c.say({ text, cat, info: cat === 'answer' ? { also: ['stuck'] } : {} });
    expect(r.d.move).toBe('hint');
    expect(c.p.view().pending).toBe('followUp');
  });

  it('"Hmm, can I think about it for a minute?" is a hold: no line, nothing owed', () => {
    const c = inFollowUp10(false);
    const r = c.say({ text: 'Hmm, can I think about it for a minute?', cat: 'question', gap: 1.2 });
    expect(r.brief.mustReply).toBe(false);
    expect(r.d.say).toBeNull();
    expect(r.d.effects).not.toContain('answerQuestion');
  });

  it('a full answer that ends "would that work?" answers the follow-up (review M4)', () => {
    const c = inFollowUp10(false);
    const r = c.say({ text: 'I would keep a table of the number of ways for each amount and add them up, would that work?', cat: 'checkIdea', gap: 1.2 });
    expect(r.d.move).toBe('ackFollowUp');
  });
});
