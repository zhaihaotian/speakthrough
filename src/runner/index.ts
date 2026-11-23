// Browser entry of the code runner: Pyodide in a module worker, served from the app's own origin.
// Nothing here runs at import time, so importing this module is safe in tests and during SSR-less
// tooling; the worker is created on the first preload() or job.

import type { CodeRunner, CreateRunner } from '@/contracts';
import { createRunnerClient } from './client';
import type { RunnerClient } from './client';
import type { WorkerLike } from './protocol';

function spawnWorker(): WorkerLike {
  if (typeof Worker === 'undefined') throw new Error('Web Workers are not available in this browser.');
  // Vite needs this exact `new Worker(new URL(...), { type: 'module' })` shape to bundle the worker.
  const worker = new Worker(new URL('./pyodide.worker.ts', import.meta.url), { type: 'module', name: 'speakthrough-python' });
  const adapter: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (message) => worker.postMessage(message),
    terminate: () => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    },
  };
  worker.onmessage = (event: MessageEvent<unknown>) => adapter.onmessage?.({ data: event.data });
  worker.onerror = (event: ErrorEvent) => {
    // Handled here (the runner reports it through its status); keep it out of window.onerror.
    event.preventDefault();
    adapter.onerror?.({ message: event.message });
  };
  return adapter;
}

/**
 * `run`, `judge` and `validate` resolve with what the code did, and reject with a RunnerError
 * only when Python itself is not available (it could not load, or the runner was disposed).
 */
export const createRunner: CreateRunner = () => createRunnerClient({ createWorker: spawnWorker });

export { RunnerError } from './protocol';

/**
 * Why Python could not load, for the UI to show next to the 'error' status; null otherwise.
 * (The CodeRunner contract has no field for it.)
 */
export function runnerLoadError(runner: CodeRunner): string | null {
  const message = (runner as Partial<RunnerClient>).loadError;
  return typeof message === 'string' ? message : null;
}
