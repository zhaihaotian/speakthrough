// Main-thread side of the code runner: owns the worker (through the link and its watchdog), runs
// one job at a time, and reports status. Environment-free: the browser entry (index.ts) and the
// Node entry (node.ts) differ only in the worker factory they pass in.

import { RUNNER_LIMITS } from '@/contracts';
import type { CodeRunner, JudgeResult, Problem, ProblemValidation, RunResult, RunnerStatus } from '@/contracts';
import { Emitter } from '@/shared/emitter';
import { judgeJob, validateJob } from './judge';
import { createWorkerLink } from './link';
import type { TimerHandle } from './link';
import { RunnerError, describeError } from './protocol';
import type { WorkerFactory } from './protocol';
import { runJob } from './run';
import type { JobContext, RunnerLimits } from './steps';

export interface RunnerClientOptions {
  createWorker: WorkerFactory;
  /** Overrides for RUNNER_LIMITS and the Pyodide load limit; tests shorten them. */
  limits?: Partial<RunnerLimits>;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => TimerHandle;
  clearTimer?: (handle: TimerHandle) => void;
}

/**
 * `run`, `judge` and `validate` reject with a RunnerError when the runner itself cannot do the
 * work; `preload` rejects with a plain Error carrying the same kind of message.
 */
export interface RunnerClient extends CodeRunner {
  /** Why Python could not load; null unless `status` is 'error'. For the UI to show. */
  readonly loadError: string | null;
}

/** Pyodide is about 13 MB on a cold cache; a slow connection needs room. */
export const DEFAULT_INIT_TIMEOUT_MS = 90_000;

export const DISPOSED_MESSAGE = 'The code runner was shut down.';

const noop = (): void => {};

export function createRunnerClient(options: RunnerClientOptions): RunnerClient {
  const limits: RunnerLimits = { ...RUNNER_LIMITS, initTimeoutMs: DEFAULT_INIT_TIMEOUT_MS, ...options.limits };
  const now = options.now ?? (() => performance.now());
  const emitter = new Emitter<{ status: (status: RunnerStatus) => void }>();

  let status: RunnerStatus = 'idle';
  let jobActive = false;
  // The running job has reached a loaded interpreter. From then on the status stays 'running'
  // even while a worker is being replaced after a timeout.
  let jobStarted = false;
  // Bumped by dispose(): jobs queued or running under an older epoch stop touching the worker.
  let epoch = 0;
  let tail: Promise<void> = Promise.resolve();

  const link = createWorkerLink({
    createWorker: options.createWorker,
    setTimer: options.setTimer ?? ((fn, ms) => setTimeout(fn, ms)),
    clearTimer: options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)),
    initTimeoutMs: limits.initTimeoutMs,
    onState: () => refresh(),
  });

  function refresh(): void {
    if (jobActive && link.state === 'ready') jobStarted = true;
    let next: RunnerStatus;
    if (jobActive && jobStarted) next = 'running';
    else if (link.state === 'loading') next = 'loading';
    else if (link.state === 'ready') next = 'ready';
    else if (link.state === 'failed') next = 'error';
    else next = 'idle';
    if (next === status) return;
    status = next;
    emitter.emit('status', next);
  }

  function contextFor(jobEpoch: number): JobContext {
    return {
      limits,
      now,
      call: (op, payload, timeoutMs) => {
        if (jobEpoch !== epoch) return Promise.resolve({ kind: 'unavailable', message: DISPOSED_MESSAGE });
        return link.call(op, payload, timeoutMs);
      },
    };
  }

  /**
   * Jobs run strictly one after another. A job resolves with whatever the code did (including
   * not loading, timing out, failing tests) and rejects with a RunnerError only when the runner
   * itself could not do the work: Python did not load, or the runner was shut down meanwhile.
   */
  function enqueue<T>(work: (ctx: JobContext) => Promise<T>): Promise<T> {
    const jobEpoch = epoch;
    const result = tail.then(async () => {
      if (jobEpoch !== epoch) throw new RunnerError(DISPOSED_MESSAGE);
      jobActive = true;
      jobStarted = false;
      refresh();
      try {
        const value = await work(contextFor(jobEpoch));
        // Shut down while it ran: whatever it collected is not a result anyone asked to keep.
        if (jobEpoch !== epoch) throw new RunnerError(DISPOSED_MESSAGE);
        return value;
      } catch (err) {
        if (jobEpoch !== epoch) throw new RunnerError(DISPOSED_MESSAGE);
        if (err instanceof RunnerError) throw err;
        throw new RunnerError(`The code runner failed: ${describeError(err)}`);
      } finally {
        // The next job (even one queued after a dispose) only starts once this one has unwound.
        jobActive = false;
        jobStarted = false;
        refresh();
      }
    });
    tail = result.then(noop, noop);
    return result;
  }

  return {
    get status() { return status; },
    get loadError() { return link.error; },

    onStatus: (cb) => emitter.on('status', cb),

    preload(): Promise<void> {
      // The link returns the same promise while a load is running or done, and has already marked
      // it handled, so `void runner.preload()` is safe and `await runner.preload()` still throws.
      return link.load();
    },

    run(code: string, problem: Problem, customInputs: string[]): Promise<RunResult> {
      // The job may start later (queued behind another one): keep the inputs as they are now.
      const inputs = [...customInputs];
      return enqueue((ctx) => runJob(ctx, code, problem, inputs));
    },

    judge(code: string, problem: Problem): Promise<JudgeResult> {
      return enqueue((ctx) => judgeJob(ctx, code, problem));
    },

    validate(problem: Problem): Promise<ProblemValidation> {
      return enqueue((ctx) => validateJob(ctx, problem));
    },

    dispose(): void {
      epoch += 1;
      jobActive = false;
      jobStarted = false;
      link.shutdown(DISPOSED_MESSAGE);
      // shutdown only reports a change of load state; cover the case where the state was already 'none'.
      refresh();
    },
  };
}
