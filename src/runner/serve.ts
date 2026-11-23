// The worker-side message loop, shared by the browser worker and the Node worker. Each entry file
// only supplies how to load Pyodide and how to post a message.

import { createEngine, isPythonError, lastLine } from './engine';
import type { Engine, PyodideLike } from './engine';
import { describeError } from './protocol';
import type { InitResult, WorkerRequest, WorkerResponse } from './protocol';

export interface ServeOptions {
  post(message: WorkerResponse): void;
  /** Loads Pyodide and the harness source. Called once, on the first `init`. */
  boot(): Promise<{ pyodide: PyodideLike; harnessSource: string }>;
  now?: () => number;
}

export function createRequestHandler(options: ServeOptions): (request: WorkerRequest) => void {
  const now = options.now ?? (() => performance.now());
  let engine: Engine | null = null;
  let booting: Promise<InitResult> | null = null;

  function boot(): Promise<InitResult> {
    const started = now();
    return options.boot().then(({ pyodide, harnessSource }) => {
      engine = createEngine(pyodide, harnessSource);
      return { version: pyodide.version ?? 'unknown', loadMs: Math.round(now() - started) };
    });
  }

  return (request) => {
    const { id } = request;
    if (request.op === 'init') {
      // A failed boot is not retried here: the client replaces the whole worker.
      booting ??= boot();
      booting.then(
        (result) => options.post({ id, ok: true, result }),
        (err: unknown) => options.post({ id, ok: false, error: describeError(err), crashed: true }),
      );
      return;
    }
    if (!engine) {
      options.post({ id, ok: false, error: 'Python is not loaded yet.', crashed: false });
      return;
    }
    try {
      options.post({ id, ok: true, result: engine.call(request.op, request.payload) });
    } catch (err) {
      const fromPython = isPythonError(err);
      const text = describeError(err);
      options.post({ id, ok: false, error: fromPython ? lastLine(text) : text, crashed: !fromPython });
    }
  };
}
