// Test doubles for the client: a scriptable worker, a manual clock and a stand-in for harness.py.
// Test fixtures only: nothing in the app imports this file.

import type { JudgeTestResult, Problem, RunCaseResult, SyntaxCheck } from '@/contracts';
import { createRunnerClient } from '../client';
import type { RunnerClient } from '../client';
import type { TimerHandle } from '../link';
import type { EngineOp, EnginePayload, InitResult, PrepareResult, ReferenceResult, ValidateTestResult, WorkerLike, WorkerRequest } from '../protocol';
import type { RunnerLimits } from '../steps';

/**
 * What the fake worker does with one request:
 * - `result` / `error`: answers on the next microtask;
 * - 'hang': never answers (runaway Python);
 * - 'hold': answers when the test calls `release()`;
 * - 'die': fires the worker's error event instead of answering.
 */
export type Reply = { result: unknown } | { error: string; crashed?: boolean } | 'hang' | 'hold' | 'die';
export type Script = (request: WorkerRequest, worker: FakeWorker) => Reply;

export class FakeWorker implements WorkerLike {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message?: string }) => void) | null = null;
  terminated = false;
  readonly requests: WorkerRequest[] = [];
  private readonly held: Array<() => void> = [];

  constructor(private readonly script: Script) {}

  postMessage(request: WorkerRequest): void {
    if (this.terminated) throw new Error('postMessage on a terminated worker');
    this.requests.push(request);
    const reply = this.script(request, this);
    if (reply === 'hang') return;
    const deliver = (): void => {
      if (this.terminated) return;
      if (reply === 'die') this.onerror?.({ message: 'worker exploded' });
      else if (reply === 'hold') throw new Error('unreachable');
      else if ('result' in reply) this.emit({ id: request.id, ok: true, result: reply.result });
      else this.emit({ id: request.id, ok: false, error: reply.error, crashed: reply.crashed ?? false });
    };
    if (reply === 'hold') this.held.push(() => this.emit({ id: request.id, ok: true, result: defaultResult(request) }));
    else queueMicrotask(deliver);
  }

  terminate(): void {
    this.terminated = true;
  }

  /** Delivers a raw message as if the worker had posted it (also after terminate, to test stale replies). */
  emit(data: unknown): void {
    this.onmessage?.({ data });
  }

  /** Answers the oldest held request with the default result. */
  release(): void {
    const next = this.held.shift();
    if (!next) throw new Error('nothing is held');
    next();
  }

  get ops(): string[] {
    return this.requests.map((request) => request.op);
  }
}

type Overrides = { [K in EngineOp]?: (payload: EnginePayload<K>, worker: FakeWorker) => Reply | undefined } & {
  init?: (worker: FakeWorker) => Reply | undefined;
};

function defaultResult(request: WorkerRequest): unknown {
  switch (request.op) {
    case 'init': return { version: 'fake', loadMs: 1 } satisfies InitResult;
    case 'prepare': return { fatal: null, stdout: '' } satisfies PrepareResult;
    case 'runCase': {
      const payload = request.payload;
      const custom = 'argsText' in payload;
      return {
        input: payload.input ?? (custom ? payload.argsText : ''),
        output: '1',
        expected: custom ? null : '1',
        ok: custom ? null : true,
        stdout: '',
        error: null,
        ms: 1,
        custom,
      } satisfies RunCaseResult;
    }
    case 'referenceFor': {
      const { index, label } = request.payload;
      return { index, label: label ?? `t${index}`, error: null, expected: 'E', refMs: 10 } satisfies ReferenceResult;
    }
    case 'judgeTest': {
      const { index, kind, label, edgeId } = request.payload;
      return {
        index, kind, label: label ?? `t${index}`, edgeId: edgeId ?? null, refMs: kind === 'large' ? 10 : null,
        tooSlow: false, expected: 'E', got: 'E', ok: true, error: null, ms: 1,
      } satisfies JudgeTestResult;
    }
    case 'validateTest':
      return { index: request.payload.index, ok: true, error: null, ms: 1 } satisfies ValidateTestResult;
    case 'check':
      return { ok: true, line: null, message: null } satisfies SyntaxCheck;
  }
}

/** A harness where everything passes, except what `overrides` decides. Return undefined to fall through. */
export function scripted(overrides: Overrides = {}): Script {
  return (request, worker) => {
    let custom: Reply | undefined;
    switch (request.op) {
      case 'init': custom = overrides.init?.(worker); break;
      case 'prepare': custom = overrides.prepare?.(request.payload, worker); break;
      case 'runCase': custom = overrides.runCase?.(request.payload, worker); break;
      case 'referenceFor': custom = overrides.referenceFor?.(request.payload, worker); break;
      case 'judgeTest': custom = overrides.judgeTest?.(request.payload, worker); break;
      case 'validateTest': custom = overrides.validateTest?.(request.payload, worker); break;
      case 'check': custom = overrides.check?.(request.payload, worker); break;
    }
    return custom ?? { result: defaultResult(request) };
  };
}

/** The passing judge result for a payload, for overrides that change one field. */
export function passing(payload: EnginePayload<'judgeTest'>): JudgeTestResult {
  return defaultResult({ id: 0, op: 'judgeTest', payload }) as JudgeTestResult;
}

export interface FakeClock {
  now(): number;
  setTimer(fn: () => void, ms: number): TimerHandle;
  clearTimer(handle: TimerHandle): void;
  /** Moves time forward and fires every timer that falls due, in order. */
  advance(ms: number): void;
  /** Timers that are armed right now. */
  pending(): number;
}

export function createFakeClock(): FakeClock {
  let time = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => time,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: time + ms, fn });
      return id;
    },
    clearTimer: (handle) => { timers.delete(handle as number); },
    advance: (ms) => {
      const end = time + ms;
      for (;;) {
        let due: [number, { at: number; fn: () => void }] | null = null;
        for (const entry of timers) if (entry[1].at <= end && (due === null || entry[1].at < due[1].at)) due = entry;
        if (due === null) break;
        time = due[1].at;
        timers.delete(due[0]);
        due[1].fn();
      }
      time = end;
    },
    pending: () => timers.size,
  };
}

/** Lets every queued microtask (promise continuation) run. Not a sleep: it yields once to the event loop. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export interface Rig {
  runner: RunnerClient;
  clock: FakeClock;
  workers: FakeWorker[];
  /** The newest worker (with a spare on, that is usually the spare). */
  worker(): FakeWorker;
  /** Every op posted so far, across all workers, in order. */
  ops(): string[];
  statuses: string[];
}

export const TEST_LIMITS: RunnerLimits = {
  caseTimeoutMs: 4000,
  largeTimeoutMs: 10000,
  slowFactor: 10,
  slowMinMs: 400,
  stdoutMaxChars: 2000,
  initTimeoutMs: 60000,
};

export interface RigOptions {
  /** Keep a spare worker, as the browser runner does. Off unless a test is about the spare. */
  spare?: boolean;
  online?: () => boolean;
}

export function createRig(script: Script = scripted(), createWorker?: () => WorkerLike, options: RigOptions = {}): Rig {
  const clock = createFakeClock();
  const workers: FakeWorker[] = [];
  const log: string[] = [];
  const spawn = (): WorkerLike => {
    const worker = new FakeWorker((request, self) => {
      log.push(request.op);
      return script(request, self);
    });
    workers.push(worker);
    return worker;
  };
  const runner = createRunnerClient({
    createWorker: createWorker ?? spawn,
    spare: options.spare,
    online: options.online,
    limits: TEST_LIMITS,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  const statuses: string[] = [runner.status];
  runner.onStatus((status) => statuses.push(status));
  return {
    runner,
    clock,
    workers,
    worker: () => {
      const last = workers[workers.length - 1];
      if (!last) throw new Error('no worker was created');
      return last;
    },
    ops: () => [...log],
    statuses,
  };
}

/** Two examples and four hidden tests; only the fields the runner reads carry content. */
export const TINY_PROBLEM: Problem = {
  id: 'tiny',
  title: 'Tiny',
  difficulty: 'easy',
  topics: [],
  source: 'generated',
  statement: '',
  spoken: '',
  examples: [
    { args: ['ab'], expected: 2, input: '"ab"', output: '2' },
    { args: ['zz'], expected: 1, input: '"zz"', output: '1' },
  ],
  entry: 'def f(s: str) -> int',
  functionName: 'f',
  starterCode: 'def f(s: str) -> int:\n    pass\n',
  compare: 'exact',
  speechPhrases: [],
  hidden: {
    constraints: [],
    edgeCases: [],
    approaches: [],
    referenceSolution: 'def f(s):\n    return len(set(s))\n',
    slowSolution: 'def f(s):\n    return len(set(s))\n',
    hints: { leading: '', narrower: '', technique: '', keyStep: '' },
    tests: [
      { kind: 'example', args: ['ab'], expected: 2, label: '"ab"' },
      { kind: 'edge', args: [''], expected: 0, label: '""', edgeId: 'empty' },
      { kind: 'random', argsPy: '["x" * 5]', label: 'xxxxx' },
      { kind: 'large', argsPy: '["x" * 100000]', label: 'large input' },
    ],
    followUps: [],
    largeInputSpoken: '100,000 characters',
  },
};
