// Wave 2: the session against the changed contracts (wrapping up, the review's timeout, and the
// voice kept out of the meter).

import { describe, expect, it } from 'vitest';
import type { CodeReview } from '@/contracts';
import { setup } from './testkit/harness';

describe('wave 2: wrapping up', () => {
  it('view.wrapUp turns true with the self-assessment and stays true; End then goes straight to the report', async () => {
    const h = setup();
    await h.start();
    expect(h.view().wrapUp).toBe(false);
    await h.say('still working on it');
    expect(h.view().wrapUp).toBe(false);

    h.policy.on('tick', { move: 'selfAssess', say: "We're out of time, so let's stop here. How do you think it went?" }, { once: true });
    await h.clock.advance(1000);
    expect(h.view().wrapUp).toBe(true);
    await h.say('I think it went fine.');
    expect(h.view().wrapUp).toBe(true);

    // The button now reads "Skip to report": one press is enough, whatever the policy's own phase says.
    h.actions.end();
    expect(h.view().status).toBe('finishing');
    expect(h.policy.count('endPressed')).toBe(0);
  });

  it('follows the policy\'s phase as well as its moves', async () => {
    const h = setup();
    await h.start();
    h.policy.state = { ...h.policy.state, phase: 'wrapUp' };
    await h.say('anything at all');
    expect(h.view().wrapUp).toBe(true);
  });
});

describe('wave 2: the cloud review', () => {
  it('a review that never comes back is given up on, and the report says it may not have arrived', async () => {
    const h = setup();
    await h.start();
    h.policy.on('doneButton', { effects: ['judge'] });
    h.policy.on('judged', { effects: ['review'] });
    h.ai.on('reviewCode', () => new Promise<CodeReview>(() => {}));

    h.actions.done();
    await h.settle();
    // The call, one retry of it, and a margin.
    await h.clock.advance(12_000 * 2 + 5000);

    expect(h.view().mic).toBe('listening');
    expect(h.ai.callsOf('reviewCode')[0]?.opts?.signal?.aborted).toBe(true);
    expect(h.view().privacyLog.some((e) => /Complexity check/.test(e.what))).toBe(false);
  });
});

describe('wave 2: the voice is not an AI call', () => {
  it('reading lines aloud leaves the meter, the call log and the report alone', async () => {
    const h = setup();
    h.policy.on('start', { move: 'opening', say: 'Hi, thanks for joining.' });
    h.policy.on('turn', { move: 'ack', say: 'Okay.' });
    await h.start();
    await h.say('hello there');

    expect(h.speaker.texts()).toEqual(['Hi, thanks for joining.', 'Okay.']);
    expect(h.view().privacyLog.some((e) => /voice/i.test(e.what))).toBe(false);
    expect(h.view().meter.byTask).not.toHaveProperty('speak');
    expect(h.view().meter).not.toHaveProperty('voice');

    h.policy.on('endPressed', { effects: ['finish'] });
    h.actions.end();
    await h.settle();
    expect(h.view().report.report?.hybrid).not.toHaveProperty('voice');
  });
});
