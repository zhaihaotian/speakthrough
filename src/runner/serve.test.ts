// The engine's JSON marshalling and the worker-side message loop, with a stand-in for Pyodide.

import { describe, expect, it } from 'vitest';
import { createEngine, isPythonError, lastLine } from './engine';
import type { PyodideLike } from './engine';
import type { WorkerRequest, WorkerResponse } from './protocol';
import { createRequestHandler } from './serve';

type PythonFunctions = Record<string, (json: string) => string>;

/** `runPython(INSTALL)` yields the install function; that yields the lookup; that yields a harness function. */
function fakePyodide(functions: PythonFunctions, installed: string[] = []): PyodideLike {
  return {
    version: '9.9.9',
    // The second snippet is the v0.3 syntax check: it yields the check function itself.
    runPython: (code: string) => (code.includes('_speakthrough_make_check') ? functions.check : (source: string) => {
      installed.push(source);
      return (name: string) => functions[name];
    }),
  };
}

class PythonError extends Error {
  override name = 'PythonError';
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('engine', () => {
  it('installs the harness once and maps each call to its Python function with JSON in and out', () => {
    const calls: Array<[string, unknown]> = [];
    const record = (name: string, result: unknown) => (json: string): string => {
      calls.push([name, JSON.parse(json)]);
      return JSON.stringify(result);
    };
    const installed: string[] = [];
    const engine = createEngine(fakePyodide({
      prepare: record('prepare', { fatal: null, stdout: 'hi' }),
      run_case: record('run_case', { ok: true }),
      reference_for: record('reference_for', { refMs: 3 }),
      judge_test: record('judge_test', { ok: false }),
      validate_test: record('validate_test', { ok: true }),
      check: record('check', { ok: false, line: 2, message: "expected ':'" }),
    }, installed), 'HARNESS SOURCE');

    expect(installed).toEqual(['HARNESS SOURCE']);
    expect(engine.prepare({ functionName: 'f', code: 'x = 1' })).toEqual({ fatal: null, stdout: 'hi' });
    expect(engine.runCase({ argsText: '"a"', compare: 'exact' })).toEqual({ ok: true });
    expect(engine.referenceFor({ kind: 'large', argsPy: '[1]', index: 4, compare: 'exact' })).toEqual({ refMs: 3 });
    expect(engine.judgeTest({ kind: 'edge', args: [''], expected: 0, index: 2, compare: 'unordered' })).toEqual({ ok: false });
    expect(engine.validateTest({ kind: 'edge', args: [''], index: 0, compare: 'float' })).toEqual({ ok: true });
    expect(engine.call('prepare', { functionName: 'g' })).toEqual({ fatal: null, stdout: 'hi' });
    expect(engine.check({ code: 'if x\n' })).toEqual({ ok: false, line: 2, message: "expected ':'" });
    expect(calls).toEqual([
      ['prepare', { functionName: 'f', code: 'x = 1' }],
      ['run_case', { argsText: '"a"', compare: 'exact' }],
      ['reference_for', { kind: 'large', argsPy: '[1]', index: 4, compare: 'exact' }],
      ['judge_test', { kind: 'edge', args: [''], expected: 0, index: 2, compare: 'unordered' }],
      ['validate_test', { kind: 'edge', args: [''], index: 0, compare: 'float' }],
      ['prepare', { functionName: 'g' }],
      ['check', { code: 'if x\n' }],
    ]);
  });

  it('tells a Python exception from a dead interpreter', () => {
    expect(isPythonError(new PythonError('Traceback'))).toBe(true);
    expect(isPythonError(new RangeError('Maximum call stack size exceeded'))).toBe(false);
    expect(isPythonError('PythonError')).toBe(false);
  });

  it('keeps the last line of a traceback', () => {
    expect(lastLine('Traceback (most recent call last):\n  File "<x>", line 1\nValueError: bad args\n\n')).toBe('ValueError: bad args');
    expect(lastLine('')).toBe('');
    expect(lastLine('x'.repeat(400))).toHaveLength(300);
  });
});

describe('worker message loop', () => {
  function serve(functions: PythonFunctions, boot?: () => Promise<{ pyodide: PyodideLike; harnessSource: string }>) {
    const posted: WorkerResponse[] = [];
    let boots = 0;
    let time = 0;
    const handle = createRequestHandler({
      post: (message) => posted.push(message),
      boot: boot ?? (async () => {
        boots += 1;
        time += 1234;
        return { pyodide: fakePyodide(functions), harnessSource: '' };
      }),
      now: () => time,
    });
    return { posted, handle: (request: WorkerRequest) => handle(request), boots: () => boots };
  }

  const functions: PythonFunctions = {
    prepare: () => JSON.stringify({ fatal: null, stdout: '' }),
    run_case: () => { throw new PythonError('Traceback (most recent call last):\n  ...\nKeyError: \'args\'\n'); },
    judge_test: () => { throw new RangeError('Maximum call stack size exceeded'); },
  };

  it('boots once on init and answers with the version and the load time', async () => {
    const worker = serve(functions);
    worker.handle({ id: 1, op: 'init' });
    worker.handle({ id: 2, op: 'init' });
    await settle();
    expect(worker.boots()).toBe(1);
    expect(worker.posted).toEqual([
      { id: 1, ok: true, result: { version: '9.9.9', loadMs: 1234 } },
      { id: 2, ok: true, result: { version: '9.9.9', loadMs: 1234 } },
    ]);
  });

  it('answers calls with the harness result', async () => {
    const worker = serve(functions);
    worker.handle({ id: 1, op: 'init' });
    await settle();
    worker.handle({ id: 2, op: 'prepare', payload: { functionName: 'f', code: '' } });
    expect(worker.posted[1]).toEqual({ id: 2, ok: true, result: { fatal: null, stdout: '' } });
  });

  it('refuses a call before Python is loaded, without claiming a crash', () => {
    const worker = serve(functions);
    worker.handle({ id: 5, op: 'prepare', payload: { functionName: 'f' } });
    expect(worker.posted).toEqual([{ id: 5, ok: false, error: 'Python is not loaded yet.', crashed: false }]);
  });

  it('reports a harness exception as an error and anything else as a crash', async () => {
    const worker = serve(functions);
    worker.handle({ id: 1, op: 'init' });
    await settle();
    worker.handle({ id: 2, op: 'runCase', payload: { argsText: '1', compare: 'exact' } });
    worker.handle({ id: 3, op: 'judgeTest', payload: { kind: 'edge', args: [], index: 0, compare: 'exact' } });
    expect(worker.posted.slice(1)).toEqual([
      { id: 2, ok: false, error: 'KeyError: \'args\'', crashed: false },
      { id: 3, ok: false, error: 'Maximum call stack size exceeded', crashed: true },
    ]);
  });

  it('reports a failed boot as a crash', async () => {
    const worker = serve(functions, () => Promise.reject(new Error('Failed to fetch dynamically imported module')));
    worker.handle({ id: 1, op: 'init' });
    await settle();
    expect(worker.posted).toEqual([{ id: 1, ok: false, error: 'Failed to fetch dynamically imported module', crashed: true }]);
  });
});
