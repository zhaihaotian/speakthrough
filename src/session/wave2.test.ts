// Wave 2: the session against the changed contracts (voice prefetch, the review's timeout, the
// meter's voice split).

import { describe, expect, it } from 'vitest';
import type { CodeReview } from '@/contracts';
import { createLeadPolicy } from './lead/policy';
import { openingLine } from './lines';
import { defer } from './testkit/fakes';
import { setup } from './testkit/harness';
import { TEST_PROBLEM } from './testkit/problem';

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

describe('wave 2: fetching the voice ahead', () => {
  it('asks for the opening at the Start click, before the microphone has answered', async () => {
    const h = setup();
    h.speech.startGate = defer<void>();
    const starting = h.actions.start();
    await h.settle();
    expect(h.view().status).toBe('preparing');
    expect(h.speaker.prefetched).toEqual([[openingLine(TEST_PROBLEM.spoken, 45 * 60)]]);
    expect(h.speaker.spoken).toEqual([]);
    h.speech.startGate.resolve();
    await starting;
  });

  it('prefetches exactly the line the real interviewer opens with', async () => {
    const h = setup({ createPolicy: createLeadPolicy });
    await h.start();
    expect(h.speaker.prefetched[0]?.[0]).toBe(h.speaker.texts()[0]);
    expect(h.speaker.texts()[0]).toContain("Here's the problem");

    const practice = setup({ createPolicy: createLeadPolicy, style: { format: 'practice' } });
    await practice.start();
    expect(practice.speaker.prefetched[0]?.[0]).toBe(practice.speaker.texts()[0]);
    expect(openingLine('', null)).toContain('The problem is on your screen.');
  });

  it('does not ask after the session has gone, and a prefetch that throws does not stop the interview', async () => {
    const broken = setup();
    broken.speaker.prefetch = () => { throw new Error('no audio context'); };
    await broken.start();
    expect(broken.view().status).toBe('live');

    const gone = setup();
    await gone.start();
    gone.policy.on('doneButton', { effects: ['judge'] });
    gone.runner.judgeGate = defer<void>();
    gone.actions.done();
    await gone.settle();
    gone.actions.dispose();
    gone.runner.judgeGate.resolve();
    await gone.settle();
    expect(gone.speaker.prefetched).toHaveLength(1);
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
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'cloud', what: 'Complexity check (no answer)' });

    h.policy.on('endPressed', { effects: ['finish'] });
    h.actions.end();
    await h.settle();
    expect(h.view().report.report?.cloudNote).toContain('a complexity check of v1 that got no answer and may not have arrived');
  });
});

describe('wave 2: the voice is not cloud inference, but it is in the privacy log', () => {
  it('logs the cloud voice once, the first time it reads a line, and not for a line that never played', async () => {
    const h = setup();
    h.policy.on('start', { move: 'opening', say: 'Hi, thanks for joining.' });
    h.policy.on('turn', { move: 'ack', say: 'Okay.' });
    await h.start();
    await h.say('hello there');

    expect(h.view().privacyLog.filter((e) => e.what === 'Interviewer voice')).toEqual([{
      t: 0, where: 'cloud', what: 'Interviewer voice', data: "the text of the interviewer's lines (read aloud by a cloud voice)",
    }]);
    // Reading lines aloud is not a cloud model call about the candidate.
    expect(h.view().meter.cloud).toBe(0);

    const silent = setup();
    silent.speaker.voice = 'none';
    silent.policy.on('start', { move: 'opening', say: 'Hi.' });
    await silent.start();
    expect(silent.view().privacyLog.some((e) => e.what === 'Interviewer voice')).toBe(false);
  });

  it('a line that was only fetched ahead also went to the cloud voice: the meter proves it, the log says it', async () => {
    const h = setup();
    await h.start();
    expect(h.view().privacyLog.some((e) => e.what === 'Interviewer voice')).toBe(false);
    h.meter.record({ t: 0, task: 'speak', source: 'cloud', latencyMs: 800, ok: true });

    expect(h.view().meter).toMatchObject({ voice: 1, cloud: 0 });
    expect(h.view().privacyLog.filter((e) => e.what === 'Interviewer voice')).toHaveLength(1);
    h.meter.record({ t: 1, task: 'speak', source: 'cloud', latencyMs: 700, ok: true });
    expect(h.view().privacyLog.filter((e) => e.what === 'Interviewer voice')).toHaveLength(1);

    h.policy.on('endPressed', { effects: ['finish'] });
    h.actions.end();
    await h.settle();
    const report = h.view().report.report;
    expect(report?.hybrid).toMatchObject({ voice: 2 });
    expect(report?.cloudNote).toContain("the text of the interviewer's lines, to be read aloud by a cloud voice");
  });
});
