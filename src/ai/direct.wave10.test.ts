// Wave 10 (decision 4): a hearing miss caused by the AI layer's own deadline says "no answer within
// N ms", never "cancelled" (the deadline timer aborts the call through the same signal as a caller).

import { describe, expect, it } from 'vitest';
import { AiAbortedError } from '@/contracts';
import { callModel } from './attempt';
import { deadlineMessage } from './direct';
import { FakePort, ManualTimers, NEVER } from './testing';
import { HEAR_IN, missOf, rig } from './testingDirect';

describe('wave 10: the deadline miss message', () => {
  it('hearing: "no answer within N ms", not "cancelled"', async () => {
    const { lm, client, timers } = rig();
    lm.answer = () => NEVER;
    const pending = missOf(client.run('hearTurn', HEAR_IN, { deadlineMs: 1500 }));
    await timers.advance(1500);
    const miss = await pending;
    expect(miss).toMatchObject({ engine: 'nano', reason: 'timeout' });
    expect(miss.message).toBe('hearTurn missed on nano (timeout): no answer within 1500 ms');
  });

  it('a caller deadline that is not a whole number of ms is printed rounded', async () => {
    const { lm, client, timers } = rig();
    lm.answer = () => NEVER;
    const pending = missOf(client.run('hearTurn', HEAR_IN, { deadlineMs: 2799.9 }));
    await timers.advance(2800);
    expect((await pending).message).toMatch(/: no answer within 2800 ms$/);
    expect(deadlineMessage(2799.9000000059605)).toBe('no answer within 2800 ms');
  });

  it('the caller stopping it is still an abort, not a miss', async () => {
    const { lm, client } = rig();
    lm.answer = () => NEVER;
    const controller = new AbortController();
    const pending = client.run('hearTurn', HEAR_IN, { signal: controller.signal });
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
