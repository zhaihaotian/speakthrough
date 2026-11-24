// Messages between the main thread and the Python worker, and the JSON payloads that travel on to
// harness.py. One request, one response, matched by id. Everything here is plain JSON.

import type { CompareMode, HiddenTest, JudgeTestResult, RunCaseResult, SyntaxCheck } from '@/contracts';

/** The harness functions the engine exposes, one worker round trip each. */
export type HarnessOp = 'prepare' | 'runCase' | 'referenceFor' | 'judgeTest' | 'validateTest';

/** Every engine call: the harness functions plus the syntax check, which lives in the engine, not harness.py. */
export type EngineOp = HarnessOp | 'check';

/** v0.3 syntax check: parsed and compiled in Python, never executed. */
export interface CheckPayload {
  code: string;
}

/** `code` omitted loads only the reference (validate); `reference` omitted loads only the code (Run). */
export interface PreparePayload {
  functionName: string;
  code?: string;
  reference?: string;
}

export interface PrepareResult {
  /** Syntax error, exception at import time or missing entry function; null when the code loaded. */
  fatal: string | null;
  /** What the code printed while it loaded. */
  stdout: string;
}

export type RunCasePayload =
  | { args: unknown[]; expected: unknown; input: string; compare: CompareMode }
  | { argsText: string; input?: string; compare: CompareMode };

export type TestPayload = HiddenTest & { index: number; compare: CompareMode };

export interface ReferenceResult {
  index: number;
  label: string;
  error: string | null;
  /** repr() of the reference solution's output; null when it raised. */
  expected: string | null;
  refMs: number;
}

export interface ValidateTestResult {
  index: number;
  ok: boolean;
  error: string | null;
  ms: number;
  got?: string;
}

export interface EngineCalls {
  prepare: { payload: PreparePayload; result: PrepareResult };
  runCase: { payload: RunCasePayload; result: RunCaseResult };
  referenceFor: { payload: TestPayload; result: ReferenceResult };
  judgeTest: { payload: TestPayload; result: JudgeTestResult };
  validateTest: { payload: TestPayload; result: ValidateTestResult };
  check: { payload: CheckPayload; result: SyntaxCheck };
}

export type EnginePayload<K extends EngineOp> = EngineCalls[K]['payload'];
export type EngineResult<K extends EngineOp> = EngineCalls[K]['result'];

export interface InitResult {
  /** Pyodide version, e.g. "314.0.8". */
  version: string;
  /** Time the worker spent loading Pyodide and installing the harness. */
  loadMs: number;
}

export type EngineRequest = { [K in EngineOp]: { id: number; op: K; payload: EnginePayload<K> } }[EngineOp];
export type WorkerRequest = { id: number; op: 'init' } | EngineRequest;

export type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  /** `crashed`: the interpreter itself is gone (not a Python exception); the worker must be replaced. */
  | { id: number; ok: false; error: string; crashed: boolean };

/**
 * The slice of a worker the client uses. Both a browser `Worker` and a `worker_threads` worker are
 * adapted to it, and tests pass a fake.
 */
export interface WorkerLike {
  postMessage(message: WorkerRequest): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
}

export type WorkerFactory = () => WorkerLike;

export function isWorkerResponse(value: unknown): value is WorkerResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { id?: unknown; ok?: unknown; error?: unknown };
  if (typeof candidate.id !== 'number' || typeof candidate.ok !== 'boolean') return false;
  return candidate.ok || typeof candidate.error === 'string';
}

/**
 * The runner itself could not do the job (Python did not load, the runner was shut down, the
 * problem data is unusable). Jobs reject with it. Anything the candidate's code does wrong is
 * never an exception: it is reported inside the result (`fatal`, a case's `error`).
 */
export class RunnerError extends Error {
  override name = 'RunnerError';
}

/** Short one-line text for an unknown thrown value. */
export function describeError(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return typeof err === 'string' ? err : String(err);
}
