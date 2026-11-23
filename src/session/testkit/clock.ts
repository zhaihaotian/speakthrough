// A hand-driven clock for tests: `now`, `setInterval` and `clearInterval` to inject into
// SessionDeps, and `advance()` to move time while letting promises settle between timers.

interface Timer {
  next: number;
  every: number;
  cb: () => void;
}

/** Lets every pending promise callback run (a macrotask turn drains the whole microtask queue). */
export function flush(): Promise<void> {
  return new Promise<void>((resolve) => { setImmediate(resolve); });
}

export class FakeClock {
  private nowMs = 0;
  private seq = 0;
  private readonly timers = new Map<number, Timer>();

  readonly now = (): number => this.nowMs;

  readonly setInterval = (cb: () => void, ms: number): unknown => {
    this.seq += 1;
    this.timers.set(this.seq, { next: this.nowMs + ms, every: Math.max(1, ms), cb });
    return this.seq;
  };

  readonly clearInterval = (handle: unknown): void => {
    this.timers.delete(handle as number);
  };

  get pending(): number {
    return this.timers.size;
  }

  /** Moves time forward by `ms`, firing due timers in order. */
  async advance(ms: number): Promise<void> {
    const target = this.nowMs + ms;
    await flush();
    for (;;) {
      let dueId = -1;
      let due: Timer | null = null;
      for (const [id, timer] of this.timers) {
        if (timer.next <= target && (due === null || timer.next < due.next)) {
          dueId = id;
          due = timer;
        }
      }
      if (due === null) break;
      this.nowMs = Math.max(this.nowMs, due.next);
      due.next += due.every;
      if (this.timers.has(dueId)) due.cb();
      await flush();
    }
    this.nowMs = target;
    await flush();
  }
}
