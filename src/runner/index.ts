// Browser entry of the code runner: Pyodide in a module worker, served from the app's own origin.
// Nothing here runs at import time, so importing this module is safe in tests and during SSR-less
// tooling; the worker is created on the first preload() or job.

import type { CreateRunner } from '@/contracts';
import { createRunnerClient } from './client';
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
 * only when the runner could not do the job at all (Python did not load or could not be started
 * again, the runner was disposed, or the problem has nothing to judge with). `lastError` says why
 * Python is not there while the status is 'error'.
 *
 * A spare worker is kept so that code killed by the watchdog costs no reload, also offline.
 */
export const createRunner: CreateRunner = () => createRunnerClient({
  createWorker: spawnWorker,
  spare: true,
  online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
});

export { RunnerError } from './protocol';
