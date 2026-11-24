// Decides which worker Python runs in. There is one active worker and, when asked for, one spare:
// a second idle worker with Pyodide already loaded. A worker killed by the watchdog cannot be
// revived, and loading a new one costs a second or more and needs Pyodide from the network or the
// HTTP cache. With a spare the next worker is in place at once, also offline; a new spare is then
// loaded in the background. Never more than one spare: every interpreter costs tens of megabytes.

import { describeError } from './protocol';
import type { EngineOp, EnginePayload, EngineResult, WorkerFactory } from './protocol';
import { RESTARTED, createPyWorker } from './pyworker';
import type { Lost, PyWorker, Settled, TimerHandle, Unsent } from './pyworker';

export type { TimerHandle } from './pyworker';

export type LoadState = 'none' | 'loading' | 'ready' | 'failed';

/** 'off': this runner keeps no spare. */
export type SpareState = 'off' | 'none' | 'loading' | 'ready';

export type Outcome<T> =
  | { kind: 'ok'; value: T }
  /** The harness rejected the call (a malformed test); the interpreter is still usable. */
  | { kind: 'error'; message: string }
  /** No answer within the limit. The worker was terminated and the next one is in place or starting. */
  | { kind: 'timeout'; limitMs: number }
  /** The worker or the interpreter died. The worker was terminated and the next one is in place or starting. */
  | { kind: 'crash'; message: string }
  /** Python is not available: it could not load, or the runner was shut down. */
  | { kind: 'unavailable'; message: string };

export interface LinkDeps {
  createWorker: WorkerFactory;
  setTimer(fn: () => void, ms: number): TimerHandle;
  clearTimer(handle: TimerHandle): void;
  /** Limit for loading Pyodide in a new worker. */
  initTimeoutMs: number;
  /** Keep a second, idle worker with Python loaded. */
  spare: boolean;
  /** Is the device online? Only used to word a failed load. Absent: unknown. */
  online?: () => boolean;
  onState(state: LoadState): void;
}

export interface WorkerLink {
  readonly state: LoadState;
  /** Why the last load failed; null unless `state` is 'failed'. */
  readonly error: string | null;
  readonly spare: SpareState;
  /** Starts a worker if there is none and resolves when Pyodide is loaded. Rejects when it cannot load. */
  load(): Promise<void>;
  call<K extends EngineOp>(op: K, payload: EnginePayload<K>, timeoutMs: number): Promise<Outcome<EngineResult<K>>>;
  /**
   * The same call on the idle spare, when there is one with Python loaded; null otherwise. For short
   * work that must not wait behind a long job on the active worker (the v0.3 syntax check). A spare
   * that dies or times out here is replaced like any lost spare.
   */
  callSpare<K extends EngineOp>(op: K, payload: EnginePayload<K>, timeoutMs: number): Promise<Outcome<EngineResult<K>>> | null;
  /** Terminates every worker. Calls in flight resolve as unavailable; a later `load` starts again. */
  shutdown(message: string): void;
}

/** Wait before trying again after a spare failed to load; doubles with every failure in a row. */
export const SPARE_RETRY_MS = 3000;
export const SPARE_RETRY_MAX_MS = 60_000;

const noop = (): void => {};
const seconds = (ms: number): string => String(Math.round(ms / 100) / 10);
const booted = (settled: Settled): boolean => settled.kind === 'response' && settled.response.ok;

export function createWorkerLink(deps: LinkDeps): WorkerLink {
  let active: PyWorker | null = null;
  // The load of the active worker; null when there is no active worker.
  let loading: Promise<void> | null = null;
  let spare: PyWorker | null = null;
  let spareRetry: TimerHandle | null = null;
  let spareFailures = 0;
  let state: LoadState = 'none';
  let error: string | null = null;
  // Why there is no worker right now although nothing failed to load (shut down, or died while idle).
  let downReason: string | null = null;

  function setState(next: LoadState, message: string | null = null): void {
    error = message;
    if (state === next) return;
    state = next;
    deps.onState(next);
  }

  function spawn(): PyWorker {
    return createPyWorker({
      createWorker: deps.createWorker,
      setTimer: deps.setTimer,
      clearTimer: deps.clearTimer,
      initTimeoutMs: deps.initTimeoutMs,
      onLost: replace,
    });
  }

  function loadFailure(settled: Settled): string {
    let what: string;
    switch (settled.kind) {
      case 'response': what = `Python could not load: ${settled.response.ok ? 'unexpected reply' : settled.response.error}`; break;
      case 'timeout': what = `Python did not load within ${seconds(deps.initTimeoutMs)} s.`; break;
      case 'died': what = `The Python worker failed to start: ${settled.message}`; break;
      case 'shutdown': return settled.message;
    }
    // The technical reason alone ("Failed to fetch ...", or no text at all when the worker script
    // could not be fetched) does not tell the user what to do: Setup shows what to do first.
    if (deps.online?.() !== false) return what;
    return `Python could not load while this device is offline. Connect to the internet, then try again. (${what.replace(/[.\s]+$/, '')})`;
  }

  /** Makes `worker` the active one and follows its load. */
  function adopt(worker: PyWorker): Promise<void> {
    active = worker;
    downReason = null;
    const attempt = worker.booted.then((settled) => {
      if (booted(settled)) {
        if (active === worker) {
          setState('ready');
          keepSpare();
        }
        return;
      }
      const message = loadFailure(settled);
      if (active === worker) {
        // A worker that answered "cannot load" is still alive: remove it so the next load starts clean.
        worker.close({ kind: 'died', message });
        active = null;
        loading = null;
        setState('failed', message);
      }
      throw new Error(message);
    });
    // Callers may fire and forget (`void runner.preload()`); the failure is kept in `state` and `error`.
    attempt.catch(noop);
    loading = attempt;
    // Only now tell listeners: one that reacts by calling load() again must get this same attempt.
    // A promoted spare that already has Python is ready on the spot, with no 'loading' in between.
    setState(worker.ready ? 'ready' : 'loading');
    if (worker.ready) keepSpare();
    return attempt;
  }

  function takeSpare(): PyWorker | null {
    const taken = spare;
    spare = null;
    return taken;
  }

  function load(): Promise<void> {
    if (loading) return loading;
    // A spare that is around, even one still loading, is the shortest way to a working interpreter.
    let next = takeSpare();
    if (!next) {
      try {
        next = spawn();
      } catch (err) {
        const message = `The Python worker could not start: ${describeError(err)}`;
        setState('failed', message);
        const rejected = Promise.reject<void>(new Error(message));
        rejected.catch(noop);
        return rejected;
      }
    }
    return adopt(next);
  }

  function spareFailed(): void {
    spareFailures += 1;
    if (spareRetry !== null) return;
    const wait = Math.min(SPARE_RETRY_MAX_MS, SPARE_RETRY_MS * 2 ** (spareFailures - 1));
    spareRetry = deps.setTimer(() => {
      spareRetry = null;
      keepSpare();
    }, wait);
  }

  /** Starts loading a spare when one is wanted and missing. Only while the active worker is ready. */
  function keepSpare(): void {
    if (!deps.spare || spare || spareRetry !== null || state !== 'ready') return;
    let created: PyWorker;
    try {
      created = spawn();
    } catch {
      spareFailed();
      return;
    }
    spare = created;
    void created.booted.then((settled) => {
      // Promoted meanwhile (adopt() follows it now) or closed by a shutdown: no longer the spare.
      if (spare !== created) return;
      if (booted(settled)) {
        spareFailures = 0;
        return;
      }
      created.close({ kind: 'died', message: loadFailure(settled) });
      spare = null;
      spareFailed();
    });
  }

  /**
   * A loaded worker is gone (killed by the watchdog, crashed, or died on its own) and something
   * must take its place, now: the caller that was waiting on it carries on in the same turn.
   */
  function replace(worker: PyWorker, lost: Lost): void {
    if (worker === spare) {
      spare = null;
      spareFailed();
      return;
    }
    if (worker !== active) return;
    active = null;
    loading = null;
    if (spare) {
      // Workers that die on their own (out of memory?) must not be replaced as fast as they die:
      // the spare takes over now, but its own successor waits like a failed spare does.
      if (lost.idle) spareFailed();
      void load().catch(noop);
      return;
    }
    if (lost.idle) {
      // Died with nobody waiting and nothing to put in its place: say that Python must be loaded
      // again, and leave the loading to whoever needs it next.
      downReason = lost.message;
      setState('none');
      return;
    }
    // In the middle of a job: bring up the next worker right away so the wait is not paid later.
    void load().catch(noop);
  }

  /** The active worker with Python loaded, or the reason there is none. */
  async function loaded(): Promise<PyWorker | string> {
    // One round, unless the worker was swapped for one that is still loading while this waited.
    for (let round = 0; round < 3; round += 1) {
      try {
        await load();
      } catch (err) {
        return describeError(err);
      }
      // The worker can be gone again by the time this continuation runs (shut down in between).
      if (!active) break;
      if (active.ready) return active;
    }
    return error ?? downReason ?? 'The Python worker is not running.';
  }

  async function call<K extends EngineOp>(op: K, payload: EnginePayload<K>, timeoutMs: number): Promise<Outcome<EngineResult<K>>> {
    const target = await loaded();
    if (typeof target === 'string') return { kind: 'unavailable', message: target };
    return exchange(target, op, payload, timeoutMs);
  }

  function callSpare<K extends EngineOp>(op: K, payload: EnginePayload<K>, timeoutMs: number): Promise<Outcome<EngineResult<K>>> | null {
    if (!spare || !spare.ready) return null;
    return exchange(spare, op, payload, timeoutMs);
  }

  async function exchange<K extends EngineOp>(target: PyWorker, op: K, payload: EnginePayload<K>, timeoutMs: number): Promise<Outcome<EngineResult<K>>> {
    const settled = await target.send({ op, payload } as Unsent, timeoutMs);
    switch (settled.kind) {
      case 'response':
        if (settled.response.ok) return { kind: 'ok', value: settled.response.result as EngineResult<K> };
        if (!settled.response.crashed) return { kind: 'error', message: settled.response.error };
        // The interpreter is gone but the worker still answers: terminate it and move on.
        if (!target.closed) {
          target.close({ kind: 'died', message: RESTARTED });
          replace(target, { message: settled.response.error, idle: false });
        }
        return { kind: 'crash', message: settled.response.error };
      case 'timeout':
        return { kind: 'timeout', limitMs: timeoutMs };
      case 'died':
        return { kind: 'crash', message: settled.message };
      case 'shutdown':
        return { kind: 'unavailable', message: settled.message };
    }
  }

  function shutdown(message: string): void {
    const old = [active, takeSpare()];
    active = null;
    loading = null;
    downReason = message;
    if (spareRetry !== null) deps.clearTimer(spareRetry);
    spareRetry = null;
    spareFailures = 0;
    for (const worker of old) worker?.close({ kind: 'shutdown', message });
    setState('none');
  }

  return {
    get state() { return state; },
    get error() { return error; },
    get spare(): SpareState {
      if (!deps.spare) return 'off';
      if (!spare) return 'none';
      return spare.ready ? 'ready' : 'loading';
    },
    load,
    call,
    callSpare,
    shutdown,
  };
}
