// What every job (Run, judge, validate) shares: load the code once, run one case at a time, and
// decide what happens after a case did not come back.

import type { Outcome } from './link';
import { RunnerError } from './protocol';
import type { EngineOp, EnginePayload, EngineResult, PreparePayload } from './protocol';

export interface RunnerLimits {
  /** Per-case wall time for Run and for ordinary hidden tests. */
  caseTimeoutMs: number;
  /** Wall time for the large test. */
  largeTimeoutMs: number;
  slowFactor: number;
  slowMinMs: number;
  stdoutMaxChars: number;
  /** Wall time for loading Pyodide in a new worker. */
  initTimeoutMs: number;
}

export interface JobContext {
  call<K extends EngineOp>(op: K, payload: EnginePayload<K>, timeoutMs: number): Promise<Outcome<EngineResult<K>>>;
  now(): number;
  limits: RunnerLimits;
}

/** A job gives up after this many cases that timed out or took the interpreter down. */
export const MAX_STRIKES = 2;

/** Reason given for every case after the job stopped; callers prefix it ("Not run: ..."). */
export const STOPPED_AFTER_STRIKES = 'two cases did not finish, so the rest were skipped.';

/** 4000 → "4"; 1500 → "1.5". */
export function seconds(ms: number): string {
  return String(Math.round(ms / 100) / 10);
}

export function timedOutMessage(limitMs: number): string {
  return `Timed out after ${seconds(limitMs)} s`;
}

const STACK_OVERFLOW = /call stack size|too much recursion|stack overflow/i;

/**
 * What to say when the interpreter itself went down under the code. `during` finishes the
 * sentence "Python stopped while ...".
 *
 * One cause gets its own words because candidates will meet it: Python's limit of 1000 nested
 * calls gives a clean RecursionError, but recursion that passes through C code (@lru_cache,
 * @cache) uses up the browser's much smaller stack first and takes the interpreter with it.
 * Measured in Chrome 158: 400 levels through @lru_cache work, 450 do not.
 */
/** The reference solution's own crash, said without the advice meant for the candidate. */
export function referenceCrash(message: string): string {
  return STACK_OVERFLOW.test(message) ? 'stack overflow (the recursion is too deep for Python in the browser)' : message;
}

export function crashMessage(during: string, message: string): string {
  if (STACK_OVERFLOW.test(message)) {
    return 'RecursionError: the recursion is too deep for Python in the browser (stack overflow). '
      + 'Recursion through @lru_cache or @cache stops after a few hundred levels here; a loop, or a dict as the cache, goes further.';
  }
  return `Python stopped while ${during}: ${message}`;
}

export interface Loaded {
  /** The code's own failure to load (syntax error, missing function, endless loop at import). */
  fatal: string | null;
  stdout: string;
  timedOut: boolean;
}

export interface Stopped {
  /**
   * - strikes: two cases did not finish;
   * - reload: after a restart the code no longer loaded;
   * - unavailable: Python itself is gone (could not be loaded again, or the runner was shut down).
   */
  by: 'strikes' | 'reload' | 'unavailable';
  /** Tail of a sentence: "Not run: " + message. */
  message: string;
}

export interface Steps {
  /** Loads the code. A non-null `fatal` ends the job. Throws RunnerError when Python is not available. */
  prepare(): Promise<Loaded>;
  /**
   * Runs one case. After a timeout or a crash the worker is new, so the code is loaded again
   * first; that reload does not count against the case's own limit. Once the job has stopped,
   * every further case resolves as `unavailable` with the reason and nothing is sent to Python.
   */
  exec<K extends EngineOp>(op: K, payload: EnginePayload<K>, timeoutMs: number): Promise<Outcome<EngineResult<K>>>;
  /** Why the job stopped early; null while it is still running cases. (A method, so that a check is never narrowed away.) */
  stopped(): Stopped | null;
}

type LoadOutcome = { kind: 'loaded'; value: Loaded } | { kind: 'unavailable'; message: string };

/** `subject` starts the message shown when loading itself hangs: "Your code" or "The reference solution". */
export function createSteps(ctx: JobContext, payload: PreparePayload, subject: string): Steps {
  let prepared = false;
  let strikes = 0;
  let stopped: Stopped | null = null;

  async function load(): Promise<LoadOutcome> {
    const limit = ctx.limits.caseTimeoutMs;
    const out = await ctx.call('prepare', payload, limit);
    switch (out.kind) {
      case 'ok':
        prepared = out.value.fatal === null;
        return { kind: 'loaded', value: { fatal: out.value.fatal, stdout: out.value.stdout, timedOut: false } };
      case 'timeout':
        return {
          kind: 'loaded',
          value: {
            fatal: `${subject} did not finish loading within ${seconds(limit)} s. Is there a loop outside the function that never ends?`,
            stdout: '',
            timedOut: true,
          },
        };
      case 'crash':
        // Python had loaded fine, so what took it down is in the code that was being loaded.
        return { kind: 'loaded', value: { fatal: crashMessage('loading the code', out.message), stdout: '', timedOut: false } };
      case 'error':
        return { kind: 'unavailable', message: `The code could not be handed to Python: ${out.message}` };
      case 'unavailable':
        return { kind: 'unavailable', message: out.message };
    }
  }

  async function prepare(): Promise<Loaded> {
    const out = await load();
    if (out.kind === 'unavailable') throw new RunnerError(out.message);
    return out.value;
  }

  function stop(by: Stopped['by'], message: string): Outcome<never> {
    stopped = { by, message };
    return { kind: 'unavailable', message };
  }

  async function exec<K extends EngineOp>(op: K, casePayload: EnginePayload<K>, timeoutMs: number): Promise<Outcome<EngineResult<K>>> {
    if (stopped !== null) return { kind: 'unavailable', message: stopped.message };
    if (!prepared) {
      const again = await load();
      if (again.kind === 'unavailable') return stop('unavailable', again.message);
      if (again.value.fatal !== null) return stop('reload', `the code could not be loaded again after a restart. ${again.value.fatal}`);
    }
    const out = await ctx.call(op, casePayload, timeoutMs);
    if (out.kind === 'timeout' || out.kind === 'crash') {
      prepared = false;
      strikes += 1;
      if (strikes >= MAX_STRIKES) stopped = { by: 'strikes', message: STOPPED_AFTER_STRIKES };
    } else if (out.kind === 'unavailable') {
      stopped = { by: 'unavailable', message: out.message };
    }
    return out;
  }

  return {
    prepare,
    exec,
    stopped: () => stopped,
  };
}
