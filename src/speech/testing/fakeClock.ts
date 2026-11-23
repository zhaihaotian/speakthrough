// Test clock: time only moves when a test says so. Not shipped in the app bundle (tests only).

import type { Timers } from '../env';

interface Pending {
  id: number;
  at: number;
  cb: () => void;
}

/** Lets every promise callback that is already queued run (and the ones they queue). */
export function flushMicrotasks(): Promise<void> {
  return new Promise<void>((resolve) => { setImmediate(resolve); });
}

export class FakeClock implements Timers {
  private time = 0;
  private seq = 0;
  private readonly pending = new Map<number, Pending>();

  now = (): number => this.time;

  setTimeout = (cb: () => void, ms: number): unknown => {
    const id = ++this.seq;
    this.pending.set(id, { id, at: this.time + Math.max(0, ms), cb });
    return id;
  };

  clearTimeout = (handle: unknown): void => {
    if (typeof handle === 'number') this.pending.delete(handle);
  };

  get timerCount(): number {
    return this.pending.size;
  }

  private nextDue(limit: number): Pending | null {
    let best: Pending | null = null;
    for (const p of this.pending.values()) {
      if (p.at > limit) continue;
      if (!best || p.at < best.at || (p.at === best.at && p.id < best.id)) best = p;
    }
    return best;
  }

  /** Moves time forward, running due timers in order. Promise callbacks do not run in between. */
  advance(ms: number): void {
    const target = this.time + ms;
    for (let due = this.nextDue(target); due; due = this.nextDue(target)) {
      this.pending.delete(due.id);
      this.time = due.at;
      due.cb();
    }
    this.time = target;
  }

  /** Like advance(), but lets promise callbacks run before and after every timer. */
  async advanceAsync(ms: number): Promise<void> {
    const target = this.time + ms;
    await flushMicrotasks();
    for (let due = this.nextDue(target); due; due = this.nextDue(target)) {
      this.pending.delete(due.id);
      this.time = due.at;
      due.cb();
      await flushMicrotasks();
    }
    this.time = target;
  }
}
