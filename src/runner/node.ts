// Node entry of the code runner, for tests and CI: the same client, engine and harness as the
// browser, with Pyodide loaded from the npm package inside a worker_threads worker. The worker is
// what makes timeouts real in Node too: runaway Python is stopped by terminating the thread.
//
// Node 20 cannot run TypeScript in a worker, so the worker entry (node.worker.ts) is bundled once
// per process with Vite (about 30 ms, nothing written to disk) and started from the bundle text.

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { build } from 'vite';
import { createRunnerClient } from './client';
import type { RunnerClient } from './client';
import type { NodeWorkerData } from './node.worker';
import { describeError } from './protocol';
import type { WorkerLike, WorkerRequest } from './protocol';
import type { RunnerLimits } from './steps';

const here = path.dirname(fileURLToPath(import.meta.url));

// A worker thread gets 4 MB of stack by default; a worker in Chrome gets less, and recursion that
// goes through C code (@lru_cache) runs out of it sooner. With 2 MB the two agree: measured with
// Pyodide 314 in Chrome 158 and Node 20, 400 levels through @lru_cache work in both, 450 in neither.
// Without this a solution could pass here and take the interpreter down in the browser.
const NODE_STACK_MB = 2;

let bundle: Promise<string> | null = null;

async function bundleWorker(): Promise<string> {
  // Vite sets NODE_ENV when it is missing; a helper used by tests must not leave that behind.
  const nodeEnv = process.env.NODE_ENV;
  try {
    const output = await build({
      configFile: false,
      envFile: false,
      logLevel: 'silent',
      root: here,
      publicDir: false,
      resolve: { alias: { '@': path.resolve(here, '..') } },
      build: {
        write: false,
        minify: false,
        sourcemap: false,
        target: 'node20',
        lib: { entry: path.join(here, 'node.worker.ts'), formats: ['cjs'], fileName: 'node.worker' },
        rollupOptions: { external: [/^node:/] },
      },
    });
    const first = Array.isArray(output) ? output[0] : output;
    const chunk = first && 'output' in first ? first.output[0] : undefined;
    if (!chunk || chunk.type !== 'chunk') throw new Error('Vite produced no worker bundle.');
    return chunk.code;
  } finally {
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
  }
}

function workerBundle(): Promise<string> {
  bundle ??= bundleWorker();
  // A failed build is not cached: the next worker tries again.
  bundle.catch(() => { bundle = null; });
  return bundle;
}

function spawnWorker(): WorkerLike {
  let real: Worker | null = null;
  let terminated = false;
  const backlog: WorkerRequest[] = [];
  const adapter: WorkerLike = {
    onmessage: null,
    onerror: null,
    // The bundle is built asynchronously; requests sent before the thread exists wait here.
    postMessage: (message) => {
      if (real) real.postMessage(message);
      else backlog.push(message);
    },
    terminate: () => {
      terminated = true;
      backlog.length = 0;
      if (real) void real.terminate();
    },
  };
  const workerData: NodeWorkerData = {
    pyodideEntry: createRequire(import.meta.url).resolve('pyodide/pyodide.mjs'),
    harnessPath: path.join(here, 'harness.py'),
  };
  workerBundle().then(
    (code) => {
      if (terminated) return;
      try {
        const thread = new Worker(code, { eval: true, workerData, name: 'speakthrough-python', resourceLimits: { stackSizeMb: NODE_STACK_MB } });
        // A runner that was never disposed must not keep the process alive.
        thread.unref();
        thread.on('message', (data: unknown) => adapter.onmessage?.({ data }));
        thread.on('error', (err) => adapter.onerror?.({ message: describeError(err) }));
        thread.on('exit', (exitCode) => {
          if (!terminated) adapter.onerror?.({ message: `The Python worker thread exited (code ${exitCode}).` });
        });
        real = thread;
        for (const message of backlog.splice(0)) thread.postMessage(message);
      } catch (err) {
        adapter.onerror?.({ message: `The worker thread could not be started: ${describeError(err)}` });
      }
    },
    (err: unknown) => {
      if (!terminated) adapter.onerror?.({ message: `The worker bundle could not be built: ${describeError(err)}` });
    },
  );
  return adapter;
}

export interface NodeRunnerOptions {
  /** Shorter limits for tests that expect a timeout. Defaults to RUNNER_LIMITS. */
  limits?: Partial<RunnerLimits>;
  /** Keep a spare worker as the browser runner does. Off by default: a second Pyodide per runner is wasted in most tests. */
  spare?: boolean;
}

/** Same results as the browser runner by construction: only the worker factory differs. */
export function createNodeRunner(options: NodeRunnerOptions = {}): RunnerClient {
  return createRunnerClient({ createWorker: spawnWorker, limits: options.limits, spare: options.spare });
}
