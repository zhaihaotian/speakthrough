// One Python worker from spawn to termination: loading Pyodide, request/response exchanges and
// the wall-clock watchdog. Running Python cannot be interrupted from inside (no SharedArrayBuffer
// without cross-origin isolation), so the only way to stop it is to terminate the worker. What
// takes its place afterwards is the link's business (link.ts).

import { describeError, isWorkerResponse } from './protocol';
import type { EngineOp, EnginePayload, WorkerFactory, WorkerLike, WorkerRequest, WorkerResponse } from './protocol';

export type TimerHandle = unknown;

/** How one exchange with the worker ended. */
export type Settled =
  | { kind: 'response'; response: WorkerResponse }
  /** No answer within the limit; the worker has been terminated. */
  | { kind: 'timeout' }
  /** The worker ended on its own, or because another request on it timed out. */
  | { kind: 'died'; message: string }
  /** The owner closed the worker. */
  | { kind: 'shutdown'; message: string };

/** A request before the worker has given it an id. */
export type Unsent = { op: 'init' } | { [K in EngineOp]: { op: K; payload: EnginePayload<K> } }[EngineOp];

export interface Lost {
  message: string;
  /** Nothing was waiting for an answer when it went. */
  idle: boolean;
}

export interface PyWorker {
  /** How loading Pyodide ended. Resolves once and never rejects. */
  readonly booted: Promise<Settled>;
  /** Pyodide is loaded and the worker is still there. */
  readonly ready: boolean;
  readonly closed: boolean;
  /** Resolves with the answer, or with the reason there will be none. A timeout terminates the worker. */
  send(request: Unsent, timeoutMs: number): Promise<Settled>;
  /** Terminates the worker and settles everything waiting on it with `result`. Does nothing the second time. */
  close(result: Settled): void;
}

export interface PyWorkerDeps {
  createWorker: WorkerFactory;
  setTimer(fn: () => void, ms: number): TimerHandle;
  clearTimer(handle: TimerHandle): void;
  /** Limit for loading Pyodide. */
  initTimeoutMs: number;
  /**
   * A worker that had loaded Python is gone and its owner did not close it: a request timed out, it
   * fired an error event, or it could no longer be reached. Called synchronously, after the worker
   * was terminated, so the owner can put the next one in place before anything else runs.
   * (A worker that never finished loading reports that through `booted` instead.)
   */
  onLost(worker: PyWorker, lost: Lost): void;
}

interface Waiting {
  timer: TimerHandle;
  settle(result: Settled): void;
}

export const RESTARTED = 'The Python worker was restarted.';
const NOT_RUNNING = 'The Python worker is not running.';

/** Spawns the worker and starts loading Pyodide. Throws when the worker cannot even be constructed. */
export function createPyWorker(deps: PyWorkerDeps): PyWorker {
  const raw: WorkerLike = deps.createWorker();
  const waiting = new Map<number, Waiting>();
  let nextId = 1;
  let initId = 0;
  let ready = false;
  let closed = false;

  function close(result: Settled): void {
    if (closed) return;
    closed = true;
    ready = false;
    raw.onmessage = null;
    raw.onerror = null;
    try { raw.terminate(); } catch { /* already gone */ }
    const entries = [...waiting.values()];
    waiting.clear();
    for (const entry of entries) {
      deps.clearTimer(entry.timer);
      entry.settle(result);
    }
  }

  function lose(message: string, idle: boolean): void {
    if (closed) return;
    const hadPython = ready;
    close({ kind: 'died', message });
    if (hadPython) deps.onLost(self, { message, idle });
  }

  raw.onmessage = (event) => {
    if (closed || !isWorkerResponse(event.data)) return;
    const entry = waiting.get(event.data.id);
    if (!entry) return;
    waiting.delete(event.data.id);
    deps.clearTimer(entry.timer);
    // Set here, not in a continuation: an owner that looks at `ready` in this same turn must see it.
    if (event.data.id === initId && event.data.ok) ready = true;
    entry.settle({ kind: 'response', response: event.data });
  };

  raw.onerror = (event) => {
    // A worker whose script cannot be fetched (offline, not cached) fires an error with no text.
    lose(event.message || 'the worker stopped without giving a reason', waiting.size === 0);
  };

  function send(request: Unsent, timeoutMs: number): Promise<Settled> {
    return new Promise<Settled>((resolve) => {
      if (closed) {
        resolve({ kind: 'died', message: NOT_RUNNING });
        return;
      }
      const id = nextId++;
      if (request.op === 'init') initId = id;
      const timer = deps.setTimer(() => {
        if (!waiting.delete(id)) return;
        resolve({ kind: 'timeout' });
        lose(RESTARTED, false);
      }, timeoutMs);
      waiting.set(id, { timer, settle: resolve });
      try {
        raw.postMessage({ id, ...request } as WorkerRequest);
      } catch (err) {
        if (waiting.delete(id)) deps.clearTimer(timer);
        resolve({ kind: 'died', message: describeError(err) });
        lose(RESTARTED, false);
      }
    });
  }

  const self: PyWorker = {
    booted: Promise.resolve({ kind: 'died', message: NOT_RUNNING }),
    get ready() { return ready; },
    get closed() { return closed; },
    send,
    close,
  };
  (self as { booted: Promise<Settled> }).booted = send({ op: 'init' }, deps.initTimeoutMs);
  return self;
}
