// A time limit for SDK calls that can wait forever (a server read with no connection, a reCAPTCHA
// script that never loads). Timers are injected so the tests never sleep.

export interface Timers {
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export class TimeoutError extends Error {
  constructor() {
    super('timed out');
    this.name = 'TimeoutError';
  }
}

/**
 * Settles like `work`, or rejects with a TimeoutError after `ms`. Work that settles after the
 * limit is ignored (including a late rejection, which therefore never surfaces as unhandled).
 */
export function withTimeout<T>(timers: Timers, work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = timers.setTimeout(() => reject(new TimeoutError()), ms);
    work.then(
      (value) => { timers.clearTimeout(timer); resolve(value); },
      (err: unknown) => { timers.clearTimeout(timer); reject(err); },
    );
  });
}
