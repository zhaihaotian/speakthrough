// A serial job queue. The policy is a state machine that must see events in the order they
// happened, and each event may need awaits (classification, speech) before the next one is handled.

export interface SerialQueue {
  /** Adds a job behind everything already queued. Resolves when the job has run or was dropped. */
  push(job: () => Promise<unknown> | void): Promise<void>;
  /** Drops the jobs that have not started. The running job finishes on its own. */
  clear(): void;
  /** Resolves when nothing is running or queued. */
  idle(): Promise<void>;
  readonly size: number;
}

interface Entry {
  job: () => Promise<unknown> | void;
  done: () => void;
}

export function createQueue(onError: (err: unknown) => void): SerialQueue {
  const pending: Entry[] = [];
  let running = false;
  let idleWaiters: (() => void)[] = [];

  async function drain(): Promise<void> {
    if (running) return;
    running = true;
    try {
      for (let entry = pending.shift(); entry; entry = pending.shift()) {
        try {
          await entry.job();
        } catch (err) {
          // One failed event must not stop the interview.
          onError(err);
        }
        entry.done();
      }
    } finally {
      running = false;
      const waiters = idleWaiters;
      idleWaiters = [];
      for (const wake of waiters) wake();
    }
  }

  return {
    push(job) {
      return new Promise<void>((done) => {
        pending.push({ job, done });
        void drain();
      });
    },
    clear() {
      for (const entry of pending.splice(0)) entry.done();
    },
    idle() {
      if (!running && pending.length === 0) return Promise.resolve();
      return new Promise<void>((resolve) => { idleWaiters.push(resolve); });
    },
    get size() {
      return pending.length + (running ? 1 : 0);
    },
  };
}
