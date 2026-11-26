// Wave 10b (the first device run of wave 10): `unansweredWhy` on every unanswered decision; the
// follow-up's own hint is the allowed hint in the brief, so the model's hint is accepted; a hint
// request does not answer the open question. Phrases are generic.

import { describe, expect, it } from 'vitest';
import { GUARD_REASONS } from './brainGuards';
import { GUARD_WHY, NO_ANSWER, SAID_NOTHING, aiNoteWhy, guardWhy } from './unansweredWhy';
import { LONG_60 } from './wave8-kit';
import type { Cell } from './wave8-kit';
import { replying, silent } from './wave7-kit';
import { coded10, inFollowUp10 } from './wave10-kit';
import type { Turn10 } from './wave10-kit';

const QUESTION = { text: 'can the amount be zero', cat: 'question', gap: 1.2 } as const;
const HINT_REQUEST: Turn10 = { text: 'okay, give me a hint', cat: 'answer', info: { also: ['stuck'] }, gap: 1.2 };
const BUILD_UP = 'Think about how you would build up the counts for each amount from smaller amounts, similar to the table approach.';
const TRIED = 'What have you tried so far for counting the combinations?';

describe('unansweredWhy: every unanswered decision says why, in words the model can act on', () => {
  it('every policy guard reason has a phrase', () => {
    for (const reason of GUARD_REASONS) {
      expect(GUARD_WHY[reason], reason).toMatch(/\w/);
      expect(guardWhy(reason)).toBe(GUARD_WHY[reason]);
    }
    expect(Object.keys(GUARD_WHY).sort()).toEqual([...GUARD_REASONS].sort());
  });

  it('the ai layer\'s guard notes become phrases; an unknown note is passed on', () => {
    expect(aiNoteWhy('writes code')).toBe('writes code');
    expect(aiNoteWhy('names a technique first (greedy)')).toBe('names a technique the candidate has not named');
    expect(aiNoteWhy('more than 2 sentences')).toBe('more than 2 sentences');
    expect(aiNoteWhy('something new')).toBe('something new');
  });

  it.each([
    ['no verdict', null, NO_ANSWER],
    ['a silent verdict', () => silent('question'), SAID_NOTHING],
    ['60 words (policy guard)', () => replying(LONG_60, { intent: 'ack', kind: 'question' }), 'more than 2 sentences or 35 words'],
    ['words the ai guard removed', () => replying(null, { intent: 'answer', guardNote: 'writes code' }), 'writes code'],
    // Wave 12, P3: a hint the model wants (its intent, or words removed as a technique or the notes)
    // is granted for the next attempt, and the reason says so (these two were 'names a technique…'
    // and 'gives a hint that is not allowed here' before).
    ['words the ai guard removed as a technique', () => replying(null, { intent: 'answer', guardNote: 'names a technique first (greedy)' }), 'a hint is allowed now: the brief gives hint level 1; say it in your own words'],
    ['a hint where none is allowed', () => replying('Think about smaller amounts first.', { intent: 'hint', kind: 'question' }), 'a hint is allowed now: the brief gives hint level 1; say it in your own words'],
  ] as [string, Cell | null, string][])('%s: unansweredWhy says so', (_name, cell, why) => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    const r = c.say({ ...QUESTION, hybrid: true, cells: [cell] });
    expect(r.d.unanswered).toBe(true);
    expect(r.d.unansweredWhy).toBe(why);
  });
});

describe('a hint request on the open follow-up (the device run)', () => {
  it('the brief allows the follow-up\'s own hint (level 1); answersPending false, still mustReply', () => {
    const c = inFollowUp10(false);
    const r = c.say({ ...HINT_REQUEST, hybrid: true, cells: [() => replying(BUILD_UP, { kind: 'stuck', intent: 'hint' })] });
    expect(r.brief.hint).toEqual({ level: 1, rung: r.brief.fallback.say });
    expect(r.brief.fallback.move).toBe('hint');
    expect(r.brief.answersPending).toBe(false);
    expect(r.brief.mustReply).toBe(true);
  });

  it.each([
    ['the hint in the model\'s words', BUILD_UP],
    ['a hint that only asks what they have tried', TRIED],
  ])('%s is accepted (it was refused as "hint not allowed")', (_name, words) => {
    const c = inFollowUp10(false);
    const r = c.say({ ...HINT_REQUEST, hybrid: true, cells: [() => replying(words, { kind: 'stuck', intent: 'hint', answersPending: true })] });
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d.words).toBe('brain');
    expect(r.d.say).toBe(words);
    expect(r.d.move).toBe('hint');
    // The follow-up stays open, and the hint is not a rung of the problem's ladder.
    expect(r.d.hintLevel).toBeNull();
    expect(c.p.view().pending).toBe('followUp');
  });

  it('"I\'m stuck" on the follow-up: the same allowed hint, and it does not answer the follow-up', () => {
    const c = inFollowUp10(false);
    const r = c.say({ text: "I'm stuck", cat: 'stuck', gap: 1.2 });
    expect(r.brief.hint?.level).toBe(1);
    expect(r.brief.answersPending).toBe(false);
    expect(r.brief.mustReply).toBe(true);
  });

  it('guard: an answer to the follow-up still answers it', () => {
    const c = inFollowUp10(false);
    const r = c.say({ text: 'we add up the ways instead of taking the minimum', cat: 'answer' });
    expect(r.brief.answersPending).toBe(true);
    expect(r.brief.hint).toBeNull();
  });
});
