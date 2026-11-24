// One on-device prompt at a time. Gemini Nano answers prompts one after another anyway; started
// together, two prompts only make each other slow (a live session measured 1.5–1.8 s per call,
// against 0.9 s for the same calls run alone). The interviewer's own tasks go first. The English
// coach waits for a quiet moment, gives way when an interviewer task arrives (it is stopped and
// queued again), and is dropped once it has waited too long for its tip to still be useful.

import { ModelError } from './port';
import type { Timers } from './port';

/**
 * 'interactive': the interviewer is waiting on it. 'speculative': hearing started before the turn
 * closed (v0.3); ahead of everything but interactive work, and it gives way to interactive work
 * (it is stopped and queued again) so it never blocks the brain. 'warmUp': loads the model; never
 * interrupted. 'background': nobody is waiting (the English coach); interrupted and dropped as needed.
 */
export type QueuePriority = 'interactive' | 'speculative' | 'warmUp' | 'background';

export interface QueueOptions {
  priority: QueuePriority;
  /** The caller's cancel: removes a waiting job, stops a running one. */
  signal?: AbortSignal;
  /** Background jobs: give up when the job has not finished starting within this long of being queued. */
  maxWaitMs?: number;
}

export interface DeviceQueue {
  /**
   * Runs `job` when the model is free. The job gets its own signal, which fires when the caller
   * cancels or (background jobs only) when an interactive job needs the model; an interrupted
   * background job is started again later. Rejects with ModelError 'busy' when a background job
   * waited longer than `maxWaitMs`, and 'aborted' when the caller cancelled it while it waited.
   */
  run<T>(job: (signal: AbortSignal) => Promise<T>, opts: QueueOptions): Promise<T>;
  /** Jobs waiting or running. */
  readonly size: number;
}

const RANK: Record<QueuePriority, number> = { interactive: 0, speculative: 1, warmUp: 2, background: 3 };

/** Running work that gives way when `incoming` arrives. */
function yieldsTo(running: QueuePriority, incoming: QueuePriority): boolean {
  if (running === 'background') return incoming === 'interactive' || incoming === 'speculative';
  return running === 'speculative' && incoming === 'interactive';
}

interface Entry {
  rank: number;
  seq: number;
  queuedAt: number;
  priority: QueuePriority;
  controller: AbortController | null;
  /** Set when an interactive job took the model away; the job then goes back in the queue. */
  interrupted: boolean;
  start(): void;
  fail(error: ModelError): void;
}

export function createDeviceQueue(timers: Timers): DeviceQueue {
  const waiting: Entry[] = [];
  let running: Entry | null = null;
  let seq = 0;

  function pump(): void {
    if (running) return;
    waiting.sort((a, b) => a.rank - b.rank || a.seq - b.seq);
    const entry = waiting.shift();
    if (!entry) return;
    running = entry;
    entry.start();
  }

  function remove(entry: Entry): boolean {
    const at = waiting.indexOf(entry);
    if (at < 0) return false;
    waiting.splice(at, 1);
    return true;
  }

  return {
    get size(): number {
      return waiting.length + (running ? 1 : 0);
    },

    run<T>(job: (signal: AbortSignal) => Promise<T>, opts: QueueOptions): Promise<T> {
      const outer = opts.signal;
      if (outer?.aborted) return Promise.reject(new ModelError('aborted', 'cancelled before it started'));
      return new Promise<T>((resolve, reject) => {
        let cancelDrop: () => void = () => {};
        let finished = false;
        seq += 1;
        const entry: Entry = {
          rank: RANK[opts.priority], seq, queuedAt: timers.now(), priority: opts.priority, controller: null, interrupted: false,
          start() {
            cancelDrop();
            const controller = new AbortController();
            entry.controller = controller;
            let pending: Promise<T>;
            try {
              pending = job(controller.signal);
            } catch (err) {
              pending = Promise.reject(err instanceof Error ? err : new Error(String(err)));
            }
            pending.then(
              (value) => { finish(); resolve(value); },
              (err: unknown) => {
                if (entry.interrupted && !outer?.aborted) {
                  // Gave way to an interviewer task: back in line, keeping its place among its peers.
                  entry.interrupted = false;
                  entry.controller = null;
                  if (running === entry) running = null;
                  if (!armDrop()) waiting.push(entry);
                  pump();
                  return;
                }
                finish();
                reject(err instanceof Error ? err : new Error(String(err)));
              },
            );
          },
          fail(error) {
            finish();
            reject(error);
          },
        };

        function finish(): void {
          if (finished) return;
          finished = true;
          cancelDrop();
          outer?.removeEventListener('abort', onAbort);
          remove(entry);
          if (running === entry) running = null;
          pump();
        }

        /** Arms the "too late to be useful" timer. True when the job is already too late. */
        function armDrop(): boolean {
          if (opts.maxWaitMs === undefined || opts.priority !== 'background') return false;
          const left = entry.queuedAt + opts.maxWaitMs - timers.now();
          const drop = (): void => entry.fail(new ModelError('busy', `the on-device model was busy for ${opts.maxWaitMs} ms`));
          if (left <= 0) { drop(); return true; }
          cancelDrop = timers.setTimer(() => { if (remove(entry)) drop(); }, left);
          return false;
        }

        function onAbort(): void {
          if (remove(entry)) entry.fail(new ModelError('aborted', 'cancelled while waiting for the on-device model'));
          else if (running === entry) entry.controller?.abort();
        }

        outer?.addEventListener('abort', onAbort, { once: true });
        if (armDrop()) return;
        waiting.push(entry);
        if (running && yieldsTo(running.priority, opts.priority) && !running.interrupted) {
          running.interrupted = true;
          running.controller?.abort();
        }
        pump();
      });
    },
  };
}
