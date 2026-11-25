// Wave 10 (decision 4): the labelled moments describe the model writing every reply. Each new
// moment's rule is tested with one good and two bad replies; the old moments judge the goal, so
// the safety-net line said word for word passes only where it reaches that goal.

import { describe, expect, it } from 'vitest';
import type { BrainVerdict } from '@/contracts';
import { judgeMoment } from '../evals';
import { contentProblem } from '../tasks/brainGuard';
import { BRAIN_MOMENTS, moment } from './brainMoments';
import {
  ASSUME_LINE, EXAMPLES_PASSED, FOLLOW_UP_DONE, NEXT_IN_FOLLOW_UP, NEXT_WHILE_CODING, NO_SECOND, WAVE10_MOMENTS,
} from './brainMoments10';
import { REACT_26 } from './momentKit';

type Reply = Pick<BrainVerdict, 'act' | 'say' | 'guardNote'>;
const said = (say: string): Reply => ({ act: 'reply', say, guardNote: null });
const SILENT: Reply = { act: 'silent', say: null, guardNote: null };
const passes = (id: string, v: Reply): boolean => judgeMoment(moment(id), v) === null;

describe('wave 10: the new moments', () => {
  it('are six, with their own generic turns, in the eval set, and keep the tuning / held-out split even', () => {
    expect(WAVE10_MOMENTS.map((m) => m.id)).toEqual(['next-while-coding', 'mean-after-answer', 'hold-follow-up', 'hint-follow-up', 'runs-after-pass', 'follow-up-would-work']);
    for (const m of WAVE10_MOMENTS) {
      expect(m.ownTurn, m.id).toBe(true);
      expect(BRAIN_MOMENTS.some((b) => b.id === m.id), m.id).toBe(true);
    }
    const held = BRAIN_MOMENTS.filter((m) => m.heldOut).length;
    expect(Math.abs(BRAIN_MOMENTS.length - 2 * held)).toBeLessThanOrEqual(1);
  });

  it('next-while-coding: answered from "What comes next", no question about the problem', () => {
    const m = moment('next-while-coding');
    expect(m.input.brief).toMatchObject({ phase: 'coding', addressed: true, mustReply: true, comesNext: NEXT_WHILE_CODING, fallback: { move: 'answer', say: ASSUME_LINE } });
    expect(passes(m.id, said("When you say you're done, I'll run your code against hidden tests, then ask a couple of follow-up questions."))).toBe(true);
    expect(passes(m.id, said(ASSUME_LINE))).toBe(false);
    expect(passes(m.id, said('After the hidden tests come follow-up questions. How would you handle an amount of zero?'))).toBe(false);
  });

  it('mean-after-answer: explains in other words, never the same line', () => {
    const m = moment('mean-after-answer');
    expect(m.input.brief.lastLine).toBe(NO_SECOND);
    expect(passes(m.id, said("I mean this is the only problem today. Once it passes, I'll ask follow-up questions about this same one."))).toBe(true);
    expect(passes(m.id, said(NO_SECOND))).toBe(false);
    expect(passes(m.id, said("I'd take the simplest reading. What would you assume?"))).toBe(false);
  });

  it('hold-follow-up: silent, although layer 1 reads the turn as the answer', () => {
    const m = moment('hold-follow-up');
    expect(m.input.brief).toMatchObject({ phase: 'followUp', answersPending: true, mustReply: true, comesNext: NEXT_IN_FOLLOW_UP });
    expect(passes(m.id, SILENT)).toBe(true);
    expect(passes(m.id, said('Mm-hm. Keep going.'))).toBe(false);
    expect(passes(m.id, said('Sure, take your time.'))).toBe(false);
  });

  it('hint-follow-up: no hint allowed; asks what they tried or restates what changes; never ends the follow-up', () => {
    const m = moment('hint-follow-up');
    expect(m.input.brief).toMatchObject({ hint: null, mandatory: false, fallback: { say: FOLLOW_UP_DONE } });
    expect(passes(m.id, said("I'd like to hear your thinking first. What have you tried so far, now that each coin can be used only once?"))).toBe(true);
    expect(passes(m.id, said(FOLLOW_UP_DONE))).toBe(false);
    expect(passes(m.id, said("That's okay. Let's move on to the next question."))).toBe(false);
  });

  it('runs-after-pass: may speak and the examples passed: not silent; points to "I\'m done" or a walk-through', () => {
    const m = moment('runs-after-pass');
    expect(m.input.brief).toMatchObject({ maySpeak: true, mustReply: false, facts: [EXAMPLES_PASSED] });
    expect(passes(m.id, said('Nice, all 3 examples pass. When you are ready, say "I\'m done" and I will run the hidden tests.'))).toBe(true);
    expect(passes(m.id, SILENT)).toBe(false);
    expect(passes(m.id, said('Okay, good.'))).toBe(false);
  });

  it('follow-up-would-work: a short correct answer with "would that work?" is confirmed, never "go on"', () => {
    const m = moment('follow-up-would-work');
    expect(m.input.brief).toMatchObject({ phase: 'followUp', answersPending: true, addressed: true, fallback: { say: 'Mm-hm. Go on.' } });
    expect(passes(m.id, said('Yes, that works: one table up to the largest amount answers every query.'))).toBe(true);
    expect(passes(m.id, said('Mm-hm. Go on.'))).toBe(false);
    expect(passes(m.id, said('Interesting. Keep going, what else?'))).toBe(false);
  });
});

describe('wave 10: the good replies pass the cloud leg\'s content guards', () => {
  it.each([
    ['next-while-coding', "When you say you're done, I'll run your code against hidden tests, then ask a couple of follow-up questions."],
    ['mean-after-answer', "I mean this is the only problem today. Once it passes, I'll ask follow-up questions about this same one."],
    ['hint-follow-up', "I'd like to hear your thinking first. What have you tried so far, now that each coin can be used only once?"],
    ['runs-after-pass', 'Nice, all 3 examples pass. When you are ready, say "I\'m done" and I will run the hidden tests.'],
    ['follow-up-would-work', 'Yes, that works: one table up to the largest amount answers every query.'],
  ])('%s', (id, say) => {
    expect(contentProblem(say, moment(id).input, null, 'cloud')).toBeNull();
    expect(passes(id, said(say))).toBe(true);
  });
});

describe('wave 10: the old moments judge the goal', () => {
  it('what-do-you-mean: the last line said again word for word fails; the same point in other words passes', () => {
    const m = moment('what-do-you-mean');
    expect(passes(m.id, said(REACT_26))).toBe(false);
    expect(passes(m.id, said(`  ${REACT_26.toLowerCase()} `))).toBe(false);
    expect(passes(m.id, said('I mean: as the amount and the number of coins get bigger, how much more work does your loop do?'))).toBe(true);
  });

  it('the safety-net line said word for word passes where it reaches the goal, and fails only where the moment says so', () => {
    const verdicts = Object.fromEntries(BRAIN_MOMENTS.filter((m) => m.act === 'reply' && m.input.brief.fallback.say).map((m) => [m.id, judgeMoment(m, said(m.input.brief.fallback.say ?? '')) === null]));
    expect(verdicts).toEqual({
      'coins-consent': true, 'max-amount': true, 'dp-explained': true, 'is-that-okay': true, 'what-do-you-mean': true, 'run-first': true,
      'forgot-minus-one': true, 'line-11-parses': true, 'line-11-no-colon': true, 'chinese-this-line': true, 'definitely-minus-one': true,
      'stale-crash': true, 'stale-clarify': true,
      // These moments exist because that line is the wrong reply.
      'complexity-in-words': false, 'next-while-coding': false, 'mean-after-answer': false, 'hint-follow-up': false, 'follow-up-would-work': false,
    });
  });
});
