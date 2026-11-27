import { describe, expect, it } from 'vitest';
import { AiUnavailableError } from '@/contracts';
import { ModelError } from './port';
import { DEVICE_INPUTS, DEVICE_REPLIES } from './testing';
import { HEAR_IN, rig } from './testingDirect';

// The client's use of the device queue: Gemini Nano answers one prompt at a time, hearing first,
// the background tasks (refineTurn, polishEnglish) last (deviceQueue.test.ts tests the queue alone).

const POLISH = DEVICE_INPUTS.polishEnglish;

describe('on-device scheduling', () => {
  it('runs one Nano prompt at a time, and hearing does not wait for a phrasing check', async () => {
    const { port, lm, timers, client } = rig();
    const started: string[] = [];
    port.device = (req) => {
      started.push('polish');
      return new Promise<string>((resolve, reject) => {
        req.signal.addEventListener('abort', () => reject(new ModelError('aborted', 'stopped')), { once: true });
        timers.setTimer(() => resolve(DEVICE_REPLIES.polishEnglish), 800);
      });
    };
    lm.answer = () => {
      started.push('hear');
      return new Promise<string>((resolve) => { timers.setTimer(() => resolve('so dp of i is the fewest coins'), 800); });
    };
    const tip = client.run('polishEnglish', POLISH);
    await timers.advance(100);
    const heard = client.run('hearTurn', HEAR_IN, { deadlineMs: 60_000 });
    await timers.advance(800);
    expect(await heard).toMatchObject({ source: 'on_device', latencyMs: 800 });
    // The phrasing check was stopped for it, then run again from the start.
    await timers.advance(800);
    expect((await tip).source).toBe('on_device');
    expect(started).toEqual(['polish', 'hear', 'polish']);
    expect(timers.pending).toBe(0);
  });

  it('a phrasing check that waited too long is dropped (rejects), and never goes to the cloud', async () => {
    const { port, lm, timers, client } = rig();
    lm.answer = () => new Promise<string>((resolve) => { timers.setTimer(() => resolve('so dp of i is the fewest coins'), 6_000); });
    port.device = () => DEVICE_REPLIES.polishEnglish;
    port.cloud = () => DEVICE_REPLIES.polishEnglish;
    const first = client.run('hearTurn', HEAR_IN, { deadlineMs: 60_000 });
    await timers.advance(1);
    const second = client.run('hearTurn', HEAR_IN, { deadlineMs: 60_000 });
    const tip = client.run('polishEnglish', POLISH).catch((err: unknown) => err);
    await timers.advance(12_000);
    await Promise.all([first, second]);
    expect(await tip).toBeInstanceOf(AiUnavailableError);
    expect(port.calls).toEqual([]);
    expect(timers.pending).toBe(0);
  });
});
