// Wave 10, third pass: a reply never says the time is up when the brief's clock says otherwise.

import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { moment } from '../evidence/brainMoments';
import { json } from '../testing';
import { contentProblem } from './brainGuard';
import { DEVICE_SYSTEM, BRAIN_SYSTEM } from './brainPrompt';
import { interviewerTurn } from './interviewerTurn';
import { TIME_CLAIM_NOTE, timeClaimProblem } from './timeClaim';

type In = TaskIO['interviewerTurn']['in'];

const base = moment('hint-follow-up').input;
const at = (secLeft: number | null): In => ({ ...base, brief: { ...base.brief, secLeft } });

describe('wave 10 third pass: the clock is the supervisor\'s', () => {
  it.each([
    'We are out of time, so let\'s wrap up.',
    'We are out of time for today anyway.',
    "Time's up, thanks for your effort.",
    "That's all the time we have.",
    'We have to stop here.',
    'We are running out of time, so let us move on.',
  ])('refused with 20 minutes left (both legs): %s', (say) => {
    expect(contentProblem(say, at(20 * 60), null, 'cloud')).toBe(TIME_CLAIM_NOTE);
    expect(contentProblem(say, at(20 * 60), null, 'device')).toBe(TIME_CLAIM_NOTE);
  });

  it('allowed when the clock agrees: up with 30 s left; nearly up with 4 minutes left, not "up" then', () => {
    expect(contentProblem("We're out of time, so let's wrap up.", at(30), null, 'cloud')).toBeNull();
    expect(contentProblem('We are running out of time.', at(240), null, 'cloud')).toBeNull();
    expect(contentProblem('We are out of time.', at(240), null, 'cloud')).toBe(TIME_CLAIM_NOTE);
  });

  it('an answer to "how much time do we have" with the brief\'s own number is allowed', () => {
    expect(contentProblem('We have about 23 minutes left.', at(23 * 60), null, 'cloud')).toBeNull();
    expect(contentProblem('There is still plenty of time: about 23 minutes.', at(23 * 60), null, 'cloud')).toBeNull();
  });

  it('an untimed interview (secLeft null) refuses the claim', () => {
    expect(timeClaimProblem('We are out of time.', null)).toBe(TIME_CLAIM_NOTE);
    expect(timeClaimProblem('We are nearly out of time.', null)).toBe(TIME_CLAIM_NOTE);
    expect(timeClaimProblem('Take your time.', null)).toBeNull();
    expect(timeClaimProblem('Does it time out on the big input?', null)).toBeNull();
  });

  it('parse() drops the words and keeps the note', () => {
    const raw = json({ heard: base.turn.heard, kind: 'stuck', also: [], answersPending: false, approachId: 'none', approachQuality: 'unclear', time: '', space: '', edgeIds: [], answerValue: '', lineRefs: [], act: 'reply', say: "We are out of time, so let's wrap up.", intent: 'ack' });
    expect(interviewerTurn.parse(raw, at(20 * 60), 'cloud')).toMatchObject({ say: null, guardNote: TIME_CLAIM_NOTE });
  });

  it('the cloud system prompt says the clock is the supervisor\'s; the device prompt does not change', () => {
    // Wave 12: "or wrap up the interview yourself" left: the model ends the wrap-up with intent close.
    expect(BRAIN_SYSTEM).toContain("- The clock is the supervisor's: never say time is up.");
    expect(DEVICE_SYSTEM).not.toMatch(/clock/);
  });
});
