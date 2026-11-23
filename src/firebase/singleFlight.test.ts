import { describe, expect, it, vi } from 'vitest';
import { singleFlight } from './singleFlight';

describe('singleFlight', () => {
  it('shares one run between overlapping calls', async () => {
    let release: () => void = () => {};
    const job = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    const run = singleFlight(job);

    const first = run();
    const second = run();
    expect(second).toBe(first);
    await Promise.resolve();
    release();
    await first;

    expect(job).toHaveBeenCalledTimes(1);
  });

  it('starts a fresh run once the previous one has settled', async () => {
    const job = vi.fn(async () => {});
    const run = singleFlight(job);
    await run();
    await run();
    expect(job).toHaveBeenCalledTimes(2);
  });

  it('starts a fresh run after a job that returned without awaiting anything', async () => {
    let calls = 0;
    // An async function with no await settles as soon as it is called.
    const run = singleFlight(async () => { calls += 1; });
    await run();
    await run();
    await run();
    expect(calls).toBe(3);
  });

  it('passes a rejection to every caller of that run, then recovers', async () => {
    let fail = true;
    const run = singleFlight(async () => {
      if (fail) throw new Error('nope');
    });

    const [a, b] = await Promise.allSettled([run(), run()]);
    expect(a.status).toBe('rejected');
    expect(b.status).toBe('rejected');

    fail = false;
    await expect(run()).resolves.toBeUndefined();
  });

  it('turns a job that throws before returning a promise into a rejection, and recovers', async () => {
    let fail = true;
    const run = singleFlight(() => {
      if (fail) throw new Error('sync failure');
      return Promise.resolve();
    });

    await expect(run()).rejects.toThrow('sync failure');
    fail = false;
    await expect(run()).resolves.toBeUndefined();
  });
});
