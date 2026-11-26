// Wave 12, the fourth full replay of a real interview: the second follow-up was offered on a tick,
// its line waited for a quiet floor, and the candidate kept typing every few seconds for two minutes,
// so it was never said; "Are we done now?" then got "Great job." and the interview stood still
// until End. Every phrase here is short, generic and our own.

import { describe, expect, it } from 'vitest';
import type { BrainVerdict } from '@/contracts';
import { tidyClosing } from './brainGuards';
import { CARRY_FOLLOW_UP, FOLLOW_UP_CARRY_SEC, NOT_QUITE_FOLLOW_UP } from './flowLines';
import { GOAL } from './goals';
import type { State } from './state';
import { replying, silent } from './wave7-kit';
import type { Cell } from './wave8-kit';
import { inFollowUp10 } from './wave10-kit';
import type { Session10 } from './wave10-kit';

const say = (words: string, patch: Partial<BrainVerdict> = {}): Cell => () => replying(words, patch);
const TALK = ['okay so the same table idea works here too', 'and the base case stays the same', 'then I just loop over the amounts',
  'and each coin adds the ways from before', 'so the order of the loops matters here', 'okay and the answer is the last entry'];

/** The first follow-up answered; from now on unprompted lines wait (the floor is never quiet long enough). */
function stalled(): Session10 {
  const c = inFollowUp10(true);
  c.say({ text: 'I would keep a table of the ways for each amount and add the ways from smaller amounts', cat: 'answer',
    cells: [say('Right, that covers it.', { kind: 'answer', intent: 'ack', answersPending: true })] });
  c.holdUnprompted(true);
  for (let k = 0; k < 10 && c.held.length === 0; k += 1) c.wait(c.now() + 1);
  expect(c.held.map((d) => d.move)).toEqual(['followUp']);
  expect(c.state().followUps.awaitingAsk).toBe(true);
  return c;
}

describe('a follow-up that is on its way is never starved', () => {
  it('the candidate keeps talking every few seconds: within the carry wait a turn carries it, as one line', () => {
    const c = stalled();
    const dueAt = c.state().followUps.dueAt as number;
    let carried: { at: number; say: string | null } | null = null;
    for (const text of TALK) {
      const r = c.say({ text, cat: 'thinking', quiet: 2, cells: [() => silent('thinking')] });
      if (r.d.effects.includes('pickFollowUp')) {
        carried = { at: r.close, say: r.d.say };
        break;
      }
    }
    expect(carried).not.toBeNull();
    expect((carried?.at ?? Infinity) - dueAt).toBeLessThan(FOLLOW_UP_CARRY_SEC + 8);
    expect(carried?.say).toBe(CARRY_FOLLOW_UP);
    // It is asked once the session reports it: the follow-up is open, nothing is due any more.
    c.askFollowUp(1);
    expect(c.p.view().pending).toBe('followUp');
    expect(c.state().followUps).toMatchObject({ awaitingAsk: false, dueAt: null, current: 1 });
  });

  it('a turn owed a reply carries it at once: layer 1\'s lead-in, or the model\'s reaction and the lead-in, one line', () => {
    const c = stalled();
    const words = 'No problem, let us move on. Okay, one more question.';
    const r = c.say({ text: 'hmm I am stuck on that one', cat: 'stuck', gap: 1.2, cells: [say(words, { kind: 'stuck', intent: 'ack' })] });
    expect(r.brief.mustReply).toBe(true);
    expect(r.brief.fallback).toEqual({ move: 'followUp', say: CARRY_FOLLOW_UP });
    expect(r.brief.nextGoal).toBe(GOAL.carryFollowUp);
    expect(r.d.effects).toContain('pickFollowUp');
    expect(r.d.say).toBe(words);
  });

  it('a question is answered first (fifth replay): the model\'s answer, then the lead-in, one line', () => {
    const c = stalled();
    const answer = 'Sure: coins one and two, amount three.';
    const r = c.say({ text: 'can you give me a test case?', cat: 'question', gap: 1.2, cells: [say(answer, { kind: 'question', intent: 'answer' })] });
    expect(r.brief.mustReply).toBe(true);
    expect(r.brief.fallback.move).not.toBe('followUp');
    expect(r.brief.nextGoal).toBe(GOAL.example);
    expect(r.d.effects).toContain('pickFollowUp');
    expect(r.d.say).toBe(`${answer} ${CARRY_FOLLOW_UP}`);
  });

  it('a hold still gets its time', () => {
    const c = stalled();
    c.wait(c.now() + FOLLOW_UP_CARRY_SEC + 1);
    const r = c.say({ text: 'hmm let me think', cat: 'thinking' });
    expect(r.d.effects).not.toContain('pickFollowUp');
  });
});

describe('"did we finish?" with a follow-up on its way, or none due', () => {
  it('one on its way: "Not quite, one more question." and the question, even when the model says goodbye', () => {
    const c = stalled();
    const r = c.say({ text: 'So, are we finished now?', cat: 'question', gap: 1.2,
      cells: [say('Yes, we are all done. Great job today!', { kind: 'question', intent: 'close' })] });
    expect(r.brief.fallback).toEqual({ move: 'followUp', say: NOT_QUITE_FOLLOW_UP });
    expect(r.brief.nextGoal).toBe(GOAL.flowOneMore);
    expect(r.d.effects).toContain('pickFollowUp');
    expect(r.d.say).toBe(NOT_QUITE_FOLLOW_UP);
    expect(c.p.view().phase).toBe('followUp');
  });

  it('none due: the wrap-up\'s first question, after the praise', () => {
    const c = stalled();
    c.say({ text: 'So, are we finished now?', cat: 'question', gap: 1.2, cells: [say('Not quite, one more question.', { kind: 'question', intent: 'ack' })] });
    c.askFollowUp(1);
    c.say({ text: 'I would sort the coins first and then fill the table the same way', cat: 'answer',
      cells: [say('Good. And what if one coin value repeats?', { kind: 'answer', intent: 'probe', answersPending: true })] });
    const r = c.say({ text: 'are we done?', cat: 'question', gap: 1.2,
      cells: [say('Yes, we are all done. Great job today!', { kind: 'question', intent: 'close' })] });
    expect(r.brief.fallback.move).toBe('selfAssess');
    expect(r.d.say).toBe('Great job. How do you think it went?');
    expect(c.p.view()).toMatchObject({ phase: 'wrapUp', pending: 'selfAssess' });
  });
});

describe('a goodbye cut down to praise never ends a turn that owes the next step', () => {
  const at = (phase: State['phase']): State => ({ phase } as State);
  const goodbye: BrainVerdict = {
    heard: 'x', kind: 'question', also: [], answersPending: false, approach: null, time: null, space: null,
    edgeIds: [], answerValue: null, lineRefs: [], act: 'reply', say: 'We are all done. Great job today!', intent: 'close', guardNote: null,
  };

  it('is followed by layer 1\'s line for the turn when that line is not fixed', () => {
    expect(tidyClosing(at('followUp'), goodbye, null, 'followUp', 'Okay, go on.')).toMatchObject({ say: 'Great job. Okay, go on.' });
    expect(tidyClosing(at('followUp'), goodbye)).toMatchObject({ say: 'Great job.' });
  });
});
