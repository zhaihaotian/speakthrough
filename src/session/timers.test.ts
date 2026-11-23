import { describe, expect, it, vi } from 'vitest';
import { createQueue } from './queue';
import { FakeClock, flush } from './testkit/clock';
import { defer } from './testkit/fakes';
import { createTimers } from './timers';

function timersOn(clock: FakeClock) {
  return createTimers({ now: clock.now, setInterval: clock.setInterval, clearInterval: clock.clearInterval });
}

describe('timers', () => {
  it('runs repeating and one-shot timers on the injected clock', async () => {
    const clock = new FakeClock();
    const timers = timersOn(clock);
    const tick = vi.fn();
    const once = vi.fn();
    const stop = timers.every(1000, tick);
    timers.after(1500, once);

    await clock.advance(3000);
    expect(tick).toHaveBeenCalledTimes(3);
    expect(once).toHaveBeenCalledTimes(1);
    expect(timers.now()).toBe(3000);

    stop();
    stop();
    await clock.advance(5000);
    expect(tick).toHaveBeenCalledTimes(3);
    expect(clock.pending).toBe(0);
  });

  it('a cancelled one-shot never fires', async () => {
    const clock = new FakeClock();
    const timers = timersOn(clock);
    const cb = vi.fn();
    const cancel = timers.after(100, cb);
    cancel();
    await clock.advance(1000);
    expect(cb).not.toHaveBeenCalled();
  });

  it('withTimeout settles with the value, the error or a timeout, and never rejects', async () => {
    const clock = new FakeClock();
    const timers = timersOn(clock);

    await expect(timers.withTimeout(Promise.resolve(7), 100)).resolves.toEqual({ ok: true, value: 7 });
    const boom = new Error('boom');
    await expect(timers.withTimeout(Promise.reject(boom), 100)).resolves.toEqual({ ok: false, reason: 'error', error: boom });
    expect(clock.pending).toBe(0);

    const slow = defer<number>();
    const result = timers.withTimeout(slow.promise, 100);
    await clock.advance(100);
    await expect(result).resolves.toEqual({ ok: false, reason: 'timeout' });
    // A late rejection is already handled: it must not surface as an unhandled rejection.
    slow.reject(new Error('late'));
    await flush();
  });

  it('dispose cancels everything and wakes whoever is waiting', async () => {
    const clock = new FakeClock();
    const timers = timersOn(clock);
    const tick = vi.fn();
    timers.every(1000, tick);
    const sleeping = timers.sleep(60_000);
    const waiting = timers.withTimeout(new Promise<number>(() => {}), 60_000);

    timers.dispose();
    timers.dispose();
    await expect(sleeping).resolves.toBeUndefined();
    await expect(waiting).resolves.toEqual({ ok: false, reason: 'disposed' });
    expect(clock.pending).toBe(0);

    // Nothing can be scheduled afterwards.
    timers.every(10, tick);
    timers.after(10, tick);
    await expect(timers.sleep(10)).resolves.toBeUndefined();
    await expect(timers.withTimeout(new Promise<number>(() => {}), 10)).resolves.toEqual({ ok: false, reason: 'disposed' });
    await clock.advance(5000);
    expect(tick).not.toHaveBeenCalled();
    expect(clock.pending).toBe(0);
  });

  it('falls back to the real clock and timers when none are injected', () => {
    const timers = createTimers({});
    expect(typeof timers.now()).toBe('number');
    const cancel = timers.after(60_000, () => {});
    cancel();
    timers.dispose();
  });
});

describe('serial queue', () => {
  it('runs jobs one at a time, in order', async () => {
    const queue = createQueue(() => {});
    const order: string[] = [];
    const gate = defer<void>();
    void queue.push(async () => {
      order.push('a:start');
      await gate.promise;
      order.push('a:end');
    });
    void queue.push(() => { order.push('b'); });
    const last = queue.push(async () => { order.push('c'); });
    await flush();
    expect(order).toEqual(['a:start']);
    expect(queue.size).toBe(3);

    gate.resolve();
    await last;
    expect(order).toEqual(['a:start', 'a:end', 'b', 'c']);
    await queue.idle();
    expect(queue.size).toBe(0);
  });

  it('reports a failing job and carries on', async () => {
    const errors: unknown[] = [];
    const queue = createQueue((err) => errors.push(err));
    const ran = vi.fn();
    void queue.push(() => { throw new Error('sync'); });
    void queue.push(() => Promise.reject(new Error('async')));
    await queue.push(ran);
    expect(errors.map((e) => (e as Error).message)).toEqual(['sync', 'async']);
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it('clear drops what has not started; the running job finishes', async () => {
    const queue = createQueue(() => {});
    const gate = defer<void>();
    const ran: string[] = [];
    const first = queue.push(async () => {
      await gate.promise;
      ran.push('first');
    });
    const dropped = queue.push(() => { ran.push('dropped'); });
    await flush();

    queue.clear();
    await dropped;
    gate.resolve();
    await first;
    await queue.idle();
    expect(ran).toEqual(['first']);

    // Still usable afterwards.
    await queue.push(() => { ran.push('later'); });
    expect(ran).toEqual(['first', 'later']);
  });
});
