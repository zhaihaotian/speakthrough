// Wave 10, the lead's additions after the ai report: the run-pass fact in the brief, a hold is never
// owed a reply in any phase, and two gaps the hybrid random sessions found (the go-ahead guard while
// coding, "never the same line twice" against the line heard last). Phrases are generic.

import { describe, expect, it } from 'vitest';
import { CODE_V2 } from '../fixtures/evidenceCoinChange';
import { RUN_PASSED_FACT } from './brief';
import { evidenceInit } from './evidenceDriver';
import { createState } from './state';
import { isFresh } from './turn';
import type { Cell } from './wave8-kit';
import { replying, silent } from './wave7-kit';
import { DP_INFO } from './wave9-kit';
import { coded10, session10 } from './wave10-kit';

const SILENT: Cell = () => silent('approach');

describe('the lead\'s addition 2: the brief says when the last run passed and the code is unchanged', () => {
  it('a passing run of this code: the fact is in brief.facts; after an edit it is gone', () => {
    const c = coded10(false);
    expect(c.say({ text: 'okay so now I need a loop over the coins here', cat: 'thinking' }).brief.facts).not.toContain(RUN_PASSED_FACT);
    c.run(true);
    expect(c.say({ text: 'okay it runs', cat: 'thinking', quiet: 0.5 }).brief.facts).toContain(RUN_PASSED_FACT);
    c.setCode(`${CODE_V2}\n`);
    expect(c.say({ text: 'okay one more change', cat: 'thinking' }).brief.facts).not.toContain(RUN_PASSED_FACT);
  });

  it('guard: a failing run gives no such fact', () => {
    const c = coded10(false);
    c.run(false);
    expect(c.say({ text: 'okay it runs', cat: 'thinking', quiet: 0.5 }).brief.facts).not.toContain(RUN_PASSED_FACT);
  });
});

describe('the lead\'s addition 3: a hold is never owed a reply, in any phase, a question open or not', () => {
  it.each([
    ['let me think about it', 'thinking'],
    ['give me a second', 'thinking'],
    ['hmm, let me think', 'question'],
    ['okay so the table is the thing, let me think about it', 'answer'],
  ] as const)('"%s" (%s) with the complexity question open: not mustReply, not answersPending, no line', (text, cat) => {
    const c = session10({ hybrid: false });
    c.say({ text: 'I would use dynamic programming with a table of the fewest coins for each amount', cat: 'approach', info: DP_INFO });
    c.wait(c.now() + 2);
    expect(c.p.view().pending).toMatch(/complexity/i);
    const r = c.say({ text, cat, gap: 1.2 });
    expect(r.brief.mustReply).toBe(false);
    expect(r.brief.answersPending).toBe(false);
    expect(r.d.say).toBeNull();
  });

  it('in hybrid mode a hold with a silent verdict is decided at once (no reply owed, nothing to ask again)', () => {
    const c = coded10(false);
    const r = c.say({ text: 'give me a second', cat: 'thinking', hybrid: true, cells: [SILENT] });
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d.say).toBeNull();
  });
});

describe('wave 10: the go-ahead guard while coding (found by the hybrid random sessions)', () => {
  it('words labelled goAhead while coding with no time claim are refused (rulesMaySpeak absent: layer 1 decides)', () => {
    const c = session10({ hybrid: false });
    c.say({ text: 'I would use dynamic programming with a table of the fewest coins for each amount', cat: 'approach', info: DP_INFO });
    c.say({ text: "I'll just start coding it", cat: 'startCoding' });
    c.setCode(CODE_V2, c.now() + 5);
    const words: Cell = () => replying("That's okay, you're close.", { kind: 'checkIdea', intent: 'goAhead' });
    const r = c.say({ text: 'is that okay', cat: 'checkIdea', gap: 1.2, cells: [words] });
    expect(r.d.words).toBe('bank');
    expect(r.d.move).not.toBe('goAhead');
  });
});

describe('wave 10: "never the same line twice" also looks at the line heard last (found by the random sessions)', () => {
  it('isFresh is false for the line played last even when a dropped line put lastSay back', () => {
    const s = createState(evidenceInit());
    s.v3.on = true;
    s.lastSay = 'An older line.';
    s.v3.lastSpokenLine = 'What does that line do with this input?';
    expect(isFresh(s, 'What does that line do with this input?')).toBe(false);
    expect(isFresh(s, 'A new line.')).toBe(true);
  });
});
