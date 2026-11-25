// Wave 10, second pass: when the session asks again after an attempt it did not use, the cloud
// turn prompt ends with a PREVIOUS ATTEMPT block. Per turn only (never the system prompt), the
// words clipped to 300 characters, never a source the content guards allow, never on the device.

import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { moment } from '../evidence/brainMoments';
import { contentProblem } from './brainGuard';
import { BRAIN_SYSTEM, cloudPrompt, deviceTurnPrompt, retryText, turnPrompt } from './brainPrompt';

type In = TaskIO['interviewerTurn']['in'];

const base = moment('next-while-coding').input;
const withRetry = (retry: In['retry']): In => ({ ...base, retry });

describe('wave 10 second pass: the previous attempt block', () => {
  it('appears only with `retry`, last, after THE TURN', () => {
    expect(cloudPrompt(base)).not.toMatch(/PREVIOUS ATTEMPT/);
    const text = cloudPrompt(withRetry({ say: 'What would you assume?', why: 'asks a question about the problem' }));
    expect(text.endsWith([
      'PREVIOUS ATTEMPT (not used)',
      'You wrote: "What would you assume?"',
      'Not used because: asks a question about the problem.',
      'Write a different reply that avoids this.',
    ].join('\n'))).toBe(true);
    expect(text.indexOf('THE TURN')).toBeLessThan(text.indexOf('PREVIOUS ATTEMPT'));
    expect(text.startsWith(cloudPrompt(base))).toBe(true);
  });

  it('"You wrote nothing." when there were no words; a trailing dot in `why` is not doubled', () => {
    expect(retryText({ say: null, why: 'said nothing although a reply is owed.' })).toBe([
      'PREVIOUS ATTEMPT (not used)', 'You wrote nothing.', 'Not used because: said nothing although a reply is owed.', 'Write a different reply that avoids this.',
    ].join('\n'));
    expect(retryText({ say: '   ', why: 'empty' })).toMatch(/\nYou wrote nothing\.\n/);
    expect(retryText(undefined)).toBe('');
  });

  it('clips the previous words to 300 characters', () => {
    const long = `Start ${'word '.repeat(200)}end`;
    const line = retryText({ say: long, why: 'too long' }).split('\n')[1] ?? '';
    const quoted = line.slice('You wrote: "'.length, -1);
    expect(quoted.length).toBeLessThanOrEqual(300);
    expect(quoted.startsWith('Start')).toBe(true);
  });

  it('stays out of the system prompt and the device prompt', () => {
    expect(BRAIN_SYSTEM).not.toMatch(/PREVIOUS ATTEMPT/);
    const retry = { say: 'Would a greedy pick work?', why: 'names a technique first' };
    expect(deviceTurnPrompt(withRetry(retry))).toBe(deviceTurnPrompt(base));
    expect(turnPrompt(withRetry(retry))).toBe(turnPrompt(base));
  });

  it('the previous words are never an allowed source for the guards', () => {
    const say = 'Does a greedy pick of 17 coins work?';
    const retry = { say, why: 'names a technique first' };
    expect(contentProblem(say, base, null, 'cloud')).toMatch(/technique|number/);
    expect(contentProblem(say, withRetry(retry), null, 'cloud')).toBe(contentProblem(say, base, null, 'cloud'));
    expect(contentProblem('There are 17 more questions.', withRetry({ say: 'There are 17 more questions.', why: 'x' }), null, 'cloud')).toMatch(/number/);
  });
});
