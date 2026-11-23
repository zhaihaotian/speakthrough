// Every wait in the session goes through the injected clock and interval (SessionDeps.now,
// setInterval, clearInterval), so tests drive time by hand and dispose() can cancel everything.

import type { SessionDeps } from '@/contracts';

export type TimedResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: 'timeout' | 'error' | 'disposed'; error?: unknown };

export interface Timers {
  /** Milliseconds on the injected clock. */
  now(): number;
  /** Repeating timer; returns its cancel function. */
  every(ms: number, cb: () => void): () => void;
  /** One-shot timer; returns its cancel function. */
  after(ms: number, cb: () => void): () => void;
  /** Resolves after `ms`, or at once when the timers are disposed (callers re-check their own state). */
  sleep(ms: number): Promise<void>;
  /** Settles with the promise or with a timeout, whichever comes first. Never rejects. */
  withTimeout<T>(promise: Promise<T>, ms: number): Promise<TimedResult<T>>;
  dispose(): void;
}

type TimerDeps = Pick<SessionDeps, 'now' | 'setInterval' | 'clearInterval'>;

export function createTimers(deps: TimerDeps): Timers {
  const now = deps.now ?? (() => performance.now());
  const set = deps.setInterval ?? ((cb: () => void, ms: number): unknown => globalThis.setInterval(cb, ms));
  const clear = deps.clearInterval
    ?? ((handle: unknown): void => { globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval>); });

  let disposed = false;
  const cancels = new Set<() => void>();
  const wakeups = new Set<() => void>();

  function every(ms: number, cb: () => void): () => void {
    if (disposed) return () => {};
    let active = true;
    const handle = set(() => { if (active) cb(); }, ms);
    const cancel = () => {
      if (!active) return;
      active = false;
      cancels.delete(cancel);
      clear(handle);
    };
    cancels.add(cancel);
    return cancel;
  }

  // The contract only injects an interval, so a one-shot is an interval that cancels itself.
  function after(ms: number, cb: () => void): () => void {
    const cancel = every(Math.max(0, ms), () => {
      cancel();
      cb();
    });
    return cancel;
  }

  function sleep(ms: number): Promise<void> {
    if (disposed) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const wake = () => {
        wakeups.delete(wake);
        cancel();
        resolve();
      };
      const cancel = after(ms, wake);
      wakeups.add(wake);
    });
  }

  function withTimeout<T>(promise: Promise<T>, ms: number): Promise<TimedResult<T>> {
    return new Promise<TimedResult<T>>((resolve) => {
      let settled = false;
      const finish = (result: TimedResult<T>) => {
        if (settled) return;
        settled = true;
        wakeups.delete(onDispose);
        cancel();
        resolve(result);
      };
      const onDispose = () => finish({ ok: false, reason: 'disposed' });
      const cancel = after(ms, () => finish({ ok: false, reason: 'timeout' }));
      wakeups.add(onDispose);
      promise.then(
        (value) => finish({ ok: true, value }),
        (error: unknown) => finish({ ok: false, reason: 'error', error }),
      );
      if (disposed) onDispose();
    });
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const cancel of [...cancels]) cancel();
    for (const wake of [...wakeups]) wake();
  }

  return { now, every, after, sleep, withTimeout, dispose };
}
