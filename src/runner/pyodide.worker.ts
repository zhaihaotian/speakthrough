// Module worker: the only place the browser loads Pyodide and runs the candidate's Python.
// Pyodide comes from the app's own origin (public/pyodide, copied from the npm package at install
// time), so it works offline once cached and no third-party server ever sees a request.

import type { PyodideLike } from './engine';
import harnessSource from './harness.py?raw';
import type { WorkerRequest, WorkerResponse } from './protocol';
import { createRequestHandler } from './serve';

// tsconfig has the DOM lib, not WebWorker, so describe the three things used from the worker scope.
interface WorkerScope {
  location: { href: string };
  postMessage(message: WorkerResponse): void;
  onmessage: ((event: { data: WorkerRequest }) => void) | null;
}

interface PyodideModule {
  loadPyodide(options: {
    indexURL: string;
    stdin?: () => string | null;
    stdout?: (line: string) => void;
    stderr?: (line: string) => void;
  }): Promise<PyodideLike>;
}

const scope = self as unknown as WorkerScope;
const quiet = (): void => {};
// Nobody can type into a worker: input() must end at once (EOFError), in the browser and in Node alike,
// instead of waiting on whatever the environment's default stdin happens to be.
const noInput = (): null => null;

const handle = createRequestHandler({
  post: (message) => scope.postMessage(message),
  boot: async () => {
    const indexURL = new URL(`${import.meta.env.BASE_URL}pyodide/`, scope.location.href).href;
    // A file in public/ cannot be imported statically; the loader is fetched at run time instead.
    const module = (await import(/* @vite-ignore */ `${indexURL}pyodide.mjs`)) as PyodideModule;
    // The harness captures stdout per case; anything else Python prints has no reader.
    const pyodide = await module.loadPyodide({ indexURL, stdin: noInput, stdout: quiet, stderr: quiet });
    return { pyodide, harnessSource };
  },
});

scope.onmessage = (event) => handle(event.data);
