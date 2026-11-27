// Small things every speech module shares: injectable timers and a timeout race. Globals are read
// lazily (at call time) so tests can install fakes.

export interface Timers {
  /** Milliseconds on the performance.now() clock. */
  now: () => number;
  setTimeout: (cb: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export const realTimers: Timers = {
  now: () => performance.now(),
  setTimeout: (cb, ms) => globalThis.setTimeout(cb, ms),
  clearTimeout: (handle) => { globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>); },
};

export const noop = (): void => {};

/** Rejects with `message` when `promise` has not settled after `ms`. The timer never outlives the race. */
export function withTimeout<T>(promise: Promise<T>, ms: number, timers: Timers, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const handle = timers.setTimeout(() => { reject(new Error(message)); }, ms);
    promise.then(
      (value) => { timers.clearTimeout(handle); resolve(value); },
      (err: unknown) => { timers.clearTimeout(handle); reject(err instanceof Error ? err : new Error(String(err))); },
    );
  });
}
