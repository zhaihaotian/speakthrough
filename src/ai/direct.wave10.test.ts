// Wave 10 (decision 4): a miss caused by the ai layer's own deadline says "no answer within N ms",
// never "cancelled" (the deadline timer aborts the call through the same signal as a caller), and
// the brain's words are guarded against what that engine's prompt showed.

import { describe, expect, it } from 'vitest';
import { AiAbortedError } from '@/contracts';
import { callModel } from './attempt';
import { deadlineMessage } from './direct';
import { moment } from './evidence/brainMoments';
import { FakePort, ManualTimers, NEVER, json } from './testing';
import { BRAIN_IN, HEAR_IN, missOf, rig } from './testingDirect';

describe('wave 10: the deadline miss message', () => {
  it('cloud: "no answer within 2800 ms", not "cancelled"', async () => {
    const { port, client, timers } = rig({ cloudBrain: true });
    port.cloud = () => NEVER;
    const pending = missOf(client.run('interviewerTurn', BRAIN_IN, { engines: ['cloud'] }));
    await timers.advance(2800);
    const miss = await pending;
    expect(miss).toMatchObject({ engine: 'cloud', reason: 'timeout' });
    expect(miss.message).toBe('interviewerTurn missed on cloud (timeout): no answer within 2800 ms');
    expect(miss.message).not.toMatch(/cancel/i);
  });

  it('device: "no answer within 4000 ms"', async () => {
    const { lm, client, timers, world } = rig();
    lm.answer = () => NEVER;
    const pending = missOf(client.run('interviewerTurn', BRAIN_IN, { engines: ['device'] }));
    await timers.advance(world.state.routing.brain.deviceDeadlineMs);
    const miss = await pending;
    expect(miss.message).toBe(`interviewerTurn missed on device (timeout): no answer within ${world.state.routing.brain.deviceDeadlineMs} ms`);
  });

  it('a caller deadline that is not a whole number of ms is printed rounded', async () => {
    const { port, client, timers } = rig({ cloudBrain: true });
    port.cloud = () => NEVER;
    const pending = missOf(client.run('interviewerTurn', BRAIN_IN, { engines: ['cloud'], deadlineMs: 2799.9 }));
    await timers.advance(2800);
    expect((await pending).message).toMatch(/: no answer within 2800 ms$/);
    expect(deadlineMessage(2799.9000000059605)).toBe('no answer within 2800 ms');
  });

  it('hearing on the device: the same words', async () => {
    const { lm, client, timers } = rig();
    lm.answer = () => NEVER;
    const pending = missOf(client.run('hearTurn', HEAR_IN, { deadlineMs: 1500 }));
    await timers.advance(1500);
    const miss = await pending;
    expect(miss.reason).toBe('timeout');
    expect(miss.message).toMatch(/: no answer within 1500 ms$/);
  });

  it('the caller stopping it is still an abort, not a miss', async () => {
    const { port, client } = rig({ cloudBrain: true });
    port.cloud = () => NEVER;
    const controller = new AbortController();
    const pending = client.run('interviewerTurn', BRAIN_IN, { engines: ['cloud'], signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(AiAbortedError);
  });

  it('callModel rounds its own timeout in the message', async () => {
    const timers = new ManualTimers();
    const port = new FakePort();
    port.cloud = () => NEVER;
    const call = callModel(port, { mode: 'ONLY_IN_CLOUD', system: 's', prompt: 'p', schema: null, cloudModel: 'm', timeoutMs: 2799.9000000059605 }, timers);
    const caught = call.catch((err: unknown) => err);
    await timers.advance(2800);
    expect(await caught).toMatchObject({ kind: 'timeout', message: 'no answer within 2800 ms' });
  });
});

describe('wave 10: the runner tells the guards which engine wrote the words', () => {
  const m = moment('next-while-coding');
  const input = { ...m.input, brief: { ...m.input.brief, fallback: { move: 'probe' as const, say: 'Would a greedy choice always work here?' } } };
  const say = 'Does a greedy pick always give the fewest coins?';

  it('cloud: a technique only the unseen safety-net line names is refused', async () => {
    const { port, client } = rig({ cloudBrain: true });
    port.cloud = () => json({ heard: m.input.turn.heard, kind: 'question', also: [], answersPending: false, approachId: 'none', approachQuality: 'unclear', time: '', space: '', edgeIds: [], answerValue: '', lineRefs: [], act: 'reply', say, intent: 'probe' });
    const result = await client.run('interviewerTurn', input, { engines: ['cloud'] });
    expect(result.value).toMatchObject({ say: null, guardNote: expect.stringMatching(/technique/) as unknown });
  });

  it('device: it saw that line as YOUR LINE, so the same words pass', async () => {
    const { lm, client } = rig();
    lm.answer = () => json({ answers: false, approach: 'none', time: '', space: '', say, intent: 'probe' });
    const result = await client.run('interviewerTurn', input, { engines: ['device'] });
    expect(result.value).toMatchObject({ say, guardNote: null });
  });
});
