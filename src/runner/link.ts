// Owns the worker: spawn, init, one request at a time, and the wall-clock watchdog. Running Python
// cannot be interrupted from inside (no SharedArrayBuffer without cross-origin isolation), so the
// only way to stop it is to terminate the worker and start a fresh one.

import { describeError, isWorkerResponse } from './protocol';
import type { EngineOp, EnginePayload, EngineRequest, EngineResult, WorkerFactory, WorkerLike, WorkerRequest, WorkerResponse } from './protocol';

export type LoadState = 'none' | 'loading' | 'ready' | 'failed';

export type Outcome<T> =
  | { kind: 'ok'; value: T }
  /** The harness rejected the call (a malformed test); the interpreter is still usable. */
  | { kind: 'error'; message: string }
  /** No answer within the limit. The worker was terminated and a fresh one is starting. */
  | { kind: 'timeout'; limitMs: number }
  /** The worker or the interpreter died. The worker was terminated and a fresh one is starting. */
  | { kind: 'crash'; message: string }
  /** Python is not available: it could not load, or the runner was shut down. */
  | { kind: 'unavailable'; message: string };

export type TimerHandle = unknown;

export interface LinkDeps {
  createWorker: WorkerFactory;
  setTimer(fn: () => void, ms: number): TimerHandle;
  clearTimer(handle: TimerHandle): void;
  /** Limit for loading Pyodide in a new worker. */
  initTimeoutMs: number;
  onState(state: LoadState): void;
}

export interface WorkerLink {
  readonly state: LoadState;
  /** Why the last load failed; null unless `state` is 'failed'. */
  readonly error: string | null;
  /** Starts a worker if there is none and resolves when Pyodide is loaded. Rejects when it cannot load. */
  load(): Promise<void>;
  call<K extends EngineOp>(op: K, payload: EnginePayload<K>, timeoutMs: number): Promise<Outcome<EngineResult<K>>>;
  /** Terminates the worker. Calls in flight resolve as unavailable; a later `load` starts again. */
  shutdown(message: string): void;
}

type Settled =
  | { kind: 'response'; response: WorkerResponse }
  | { kind: 'timeout' }
  | { kind: 'died'; message: string }
  | { kind: 'shutdown'; message: string };

interface Waiting {
  timer: TimerHandle;
  settle(result: Settled): void;
}

const noop = (): void => {};
const seconds = (ms: number): string => String(Math.round(ms / 100) / 10);

export function createWorkerLink(deps: LinkDeps): WorkerLink {
  let worker: WorkerLike | null = null;
  let loading: Promise<void> | null = null;
  let state: LoadState = 'none';
  let error: string | null = null;
  let nextId = 1;
  // Bumped whenever a worker is spawned or the link is shut down, so a continuation that belongs
  // to an older worker can tell that it is stale.
  let generation = 0;
  // Why there is no worker right now although nothing failed to load (shut down, or died while idle).
  let downReason: string | null = null;
  const waiting = new Map<number, Waiting>();

  function setState(next: LoadState, message: string | null = null): void {
    error = message;
    if (state === next) return;
    state = next;
    deps.onState(next);
  }

  /** Terminates the current worker and settles everything that was waiting on it. */
  function kill(result: Settled): void {
    const old = worker;
    worker = null;
    loading = null;
    if (old) {
      old.onmessage = null;
      old.onerror = null;
      try { old.terminate(); } catch { /* already gone */ }
    }
    const entries = [...waiting.values()];
    waiting.clear();
    for (const entry of entries) {
      deps.clearTimer(entry.timer);
      entry.settle(result);
    }
  }

  function attach(target: WorkerLike): void {
    target.onmessage = (event) => {
      if (target !== worker || !isWorkerResponse(event.data)) return;
      const entry = waiting.get(event.data.id);
      if (!entry) return;
      waiting.delete(event.data.id);
      deps.clearTimer(entry.timer);
      entry.settle({ kind: 'response', response: event.data });
    };
    target.onerror = (event) => {
      if (target !== worker) return;
      const idle = waiting.size === 0;
      // A worker whose script cannot be fetched (offline, not cached) fires an error with no text.
      const message = event.message || 'the worker stopped without giving a reason';
      kill({ kind: 'died', message });
      // Died with nobody waiting: nothing will notice, so say that Python must be loaded again.
      if (idle && state === 'ready') {
        downReason = message;
        setState('none');
      }
    };
  }

  function exchange(target: WorkerLike, request: WorkerRequest, timeoutMs: number): Promise<Settled> {
    return new Promise<Settled>((resolve) => {
      const timer = deps.setTimer(() => {
        if (!waiting.delete(request.id)) return;
        kill({ kind: 'died', message: 'The Python worker was restarted.' });
        resolve({ kind: 'timeout' });
      }, timeoutMs);
      waiting.set(request.id, { timer, settle: resolve });
      try {
        target.postMessage(request);
      } catch (err) {
        if (waiting.delete(request.id)) deps.clearTimer(timer);
        if (target === worker) kill({ kind: 'died', message: 'The Python worker was restarted.' });
        resolve({ kind: 'died', message: describeError(err) });
      }
    });
  }

  function loadFailure(settled: Settled): string {
    switch (settled.kind) {
      case 'response': return `Python could not load: ${settled.response.ok ? 'unexpected reply' : settled.response.error}`;
      case 'timeout': return `Python did not load within ${seconds(deps.initTimeoutMs)} s.`;
      case 'died': return `The Python worker failed to start: ${settled.message}`;
      case 'shutdown': return settled.message;
    }
  }

  function load(): Promise<void> {
    if (loading) return loading;
    generation += 1;
    const mine = generation;
    let created: WorkerLike;
    try {
      created = deps.createWorker();
    } catch (err) {
      const message = `The Python worker could not start: ${describeError(err)}`;
      setState('failed', message);
      const rejected = Promise.reject<void>(new Error(message));
      rejected.catch(noop);
      return rejected;
    }
    worker = created;
    downReason = null;
    attach(created);
    const attempt = exchange(created, { id: nextId++, op: 'init' }, deps.initTimeoutMs).then((settled) => {
      if (settled.kind === 'response' && settled.response.ok) {
        if (mine === generation) setState('ready');
        return;
      }
      const message = loadFailure(settled);
      if (mine === generation) {
        // A worker that answered "cannot load" is still alive: remove it so the next load starts clean.
        kill({ kind: 'died', message });
        setState('failed', message);
      }
      throw new Error(message);
    });
    // Callers may fire and forget (`void runner.preload()`); the failure is kept in `state` and `error`.
    attempt.catch(noop);
    loading = attempt;
    // Only now tell listeners: one that reacts by calling load() again must get this same attempt.
    setState('loading');
    return attempt;
  }

  /** After a timeout or a crash: bring up the next worker right away so the wait is not paid later. */
  function restart(mine: number): void {
    if (mine !== generation) return;
    if (worker) kill({ kind: 'died', message: 'The Python worker was restarted.' });
    void load().catch(noop);
  }

  async function call<K extends EngineOp>(op: K, payload: EnginePayload<K>, timeoutMs: number): Promise<Outcome<EngineResult<K>>> {
    try {
      await load();
    } catch (err) {
      return { kind: 'unavailable', message: describeError(err) };
    }
    // The worker can be gone again by the time this continuation runs (shut down in between).
    const target = worker;
    if (!target) return { kind: 'unavailable', message: error ?? downReason ?? 'The Python worker is not running.' };
    const mine = generation;
    const request = { id: nextId++, op, payload } as EngineRequest;
    const settled = await exchange(target, request, timeoutMs);
    switch (settled.kind) {
      case 'response':
        if (settled.response.ok) return { kind: 'ok', value: settled.response.result as EngineResult<K> };
        if (!settled.response.crashed) return { kind: 'error', message: settled.response.error };
        restart(mine);
        return { kind: 'crash', message: settled.response.error };
      case 'timeout':
        restart(mine);
        return { kind: 'timeout', limitMs: timeoutMs };
      case 'died':
        restart(mine);
        return { kind: 'crash', message: settled.message };
      case 'shutdown':
        return { kind: 'unavailable', message: settled.message };
    }
  }

  function shutdown(message: string): void {
    generation += 1;
    downReason = message;
    kill({ kind: 'shutdown', message });
    setState('none');
  }

  return {
    get state() { return state; },
    get error() { return error; },
    load,
    call,
    shutdown,
  };
}
