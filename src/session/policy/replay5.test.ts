// Wave 12, the fifth full replay of a real interview: a turn owed a reply ended with "The interviewer
// has no answer to that yet." because the model's words were refused on both attempts, and a demand
// for a verdict was answered with the next follow-up instead. Every phrase here is short and our own.

import { describe, expect, it } from 'vitest';
import type { BrainVerdict } from '@/contracts';
import { PASS_NOTICED, CARRY_FOLLOW_UP } from './flowLines';
import { GOAL } from './goals';
import { replying, silent } from './wave7-kit';
import type { Cell } from './wave8-kit';
import { coded10, inFollowUp10 } from './wave10-kit';
import type { Session10 } from './wave10-kit';

const say = (words: string, patch: Partial<BrainVerdict> = {}): Cell => () => replying(words, patch);
const removed = (patch: Partial<BrainVerdict> = {}): Cell => () => replying(null, { guardNote: 'names a technique first (every pair of lines)', ...patch });

describe('the final attempt of a turn owed a reply never ends in silence when layer 1 has a line', () => {
  it('the model\'s words refused, then removed by the AI layer: layer 1\'s line is said', () => {
    const c = coded10(false);
    c.run(true);
    c.wait(c.now() + 2);
    const r = c.say({ text: "okay, so what is the next step then", cat: 'thinking', gap: 1.2, final: true, hybrid: true,
      cells: [removed({ kind: 'thinking', intent: 'probe' }), removed({ kind: 'thinking', intent: 'probe' })] });
    expect(r.brief.mustReply).toBe(true);
    expect(r.attempts[0]?.d.unanswered).toBe(true);
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d).toMatchObject({ words: 'bank', say: PASS_NOTICED });
  });

  it('a silent model twice on an owed turn: layer 1\'s line; a hard guard\'s words are never said', () => {
    const c = coded10(false);
    c.wait(c.now() + 2);
    const quiet = c.say({ text: 'can the amount be zero?', cat: 'question', gap: 1.2, final: true, hybrid: true, cells: [() => silent('question'), () => silent('question')] });
    expect(quiet.d.unanswered).toBeUndefined();
    expect(quiet.d.say !== null || quiet.d.effects.includes('answerQuestion')).toBe(true);
    const role = say("I'll add a check for zero first.", { kind: 'question', intent: 'answer' });
    const r = c.say({ text: 'can the coin list be empty?', cat: 'question', gap: 1.2, final: true, hybrid: true, cells: [role, role] });
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d.say ?? '').not.toMatch(/I'll add/);
  });

  it('a turn not owed a reply keeps its silence', () => {
    const c = coded10(false);
    c.wait(c.now() + 2);
    const r = c.say({ text: 'okay now the loop over the coins goes here', cat: 'thinking', final: true, hybrid: true, cells: [() => silent('thinking'), () => silent('thinking')] });
    expect(r.d.say).toBeNull();
  });
});

describe('a carried follow-up never takes the place of an answer (fifth replay addendum)', () => {
  /** The first follow-up answered; the next one offered and held back (the floor never quiet). */
  function stalled(): Session10 {
    const c = inFollowUp10(true);
    c.say({ text: 'I would keep a table of the ways for each amount and add the ways from smaller amounts', cat: 'answer',
      cells: [say('Right, that covers it.', { kind: 'answer', intent: 'ack', answersPending: true })] });
    c.holdUnprompted(true);
    for (let k = 0; k < 10 && c.held.length === 0; k += 1) c.wait(c.now() + 1);
    expect(c.state().followUps.awaitingAsk).toBe(true);
    return c;
  }

  it('"Tell me I\'m right or not." with a follow-up waiting: the verdict first, then the lead-in, one line', () => {
    const c = stalled();
    const verdict = 'Not quite: the table needs one more slot for the amount itself.';
    const r = c.say({ text: "Tell me whether I am right.", cat: 'thinking', gap: 1.2, cells: [say(verdict, { kind: 'question', intent: 'answer' })] });
    expect(r.brief.fallback.move).not.toBe('followUp');
    // Either verdict goal: the follow-up's own, or the plain one (the wording decides which matches).
    expect([GOAL.checkFollowUp, GOAL.verdict]).toContain(r.brief.nextGoal);
    expect(r.d.say).toBe(`${verdict} ${CARRY_FOLLOW_UP}`);
    expect(r.d.effects).toContain('pickFollowUp');
  });

  it('the model\'s words gone on that turn: layer 1 answers, and the follow-up rides on the next turn instead', () => {
    const c = stalled();
    const r = c.say({ text: "Tell me whether I am right.", cat: 'thinking', gap: 1.2, final: true,
      cells: [removed({ kind: 'question', intent: 'answer' }), removed({ kind: 'question', intent: 'answer' })] });
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d.effects).not.toContain('pickFollowUp');
    expect(r.d.say !== null || r.d.effects.includes('answerQuestion')).toBe(true);
    const next = c.say({ text: 'okay so what now?', cat: 'question', gap: 1.2, cells: [say('Not quite, one more question.', { kind: 'question', intent: 'ack' })] });
    expect(next.d.effects).toContain('pickFollowUp');
  });
});
