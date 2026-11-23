// worker_threads entry for the Node runner. Not imported by anything: node.ts bundles this file
// on demand and starts it in a worker, so Node gets the same wall-clock kill switch as the
// browser (terminate the worker) and the same engine and message loop.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import type { PyodideLike } from './engine';
import type { WorkerRequest } from './protocol';
import { createRequestHandler } from './serve';

export interface NodeWorkerData {
  /** Absolute path of node_modules/pyodide/pyodide.mjs. */
  pyodideEntry: string;
  /** Absolute path of harness.py. */
  harnessPath: string;
}

interface PyodideModule {
  loadPyodide(options: { indexURL: string; stdout?: (line: string) => void; stderr?: (line: string) => void }): Promise<PyodideLike>;
}

const port = parentPort;
if (!port) throw new Error('node.worker.ts must run in a worker thread.');
const data = workerData as NodeWorkerData;
const quiet = (): void => {};

const handle = createRequestHandler({
  post: (message) => port.postMessage(message),
  boot: async () => {
    const module = (await import(/* @vite-ignore */ pathToFileURL(data.pyodideEntry).href)) as PyodideModule;
    const pyodide = await module.loadPyodide({
      indexURL: path.dirname(data.pyodideEntry) + path.sep,
      stdout: quiet,
      stderr: quiet,
    });
    return { pyodide, harnessSource: readFileSync(data.harnessPath, 'utf8') };
  },
});

port.on('message', (request: WorkerRequest) => handle(request));
