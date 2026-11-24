// Hand-written fakes for the AI client, the code runner and the meter. They record what was asked
// of them and let a test decide when and how each call answers. (Speech fakes: ./speech.)

import { AiMissError, AiUnavailableError, CLOUD_ONLY_TASKS, EMPTY_METER } from '@/contracts';
import type {
  AiClient, AiResult, AiSource, BrainNotes, CallRecord, CodeRunner, JudgeResult, Meter, MeterSnapshot, PrivacyEntry,
  Problem, ProblemValidation, ReportAi, RunOpts, RunResult, RunnerStatus, SpeechChunk, SyntaxCheck, TaskIO, TaskName,
} from '@/contracts';
import { judgeResult, runResult } from './problem';

export interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(err: unknown): void;
}

export function defer<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const ANSWERED = Symbol('answered');
interface Answered<O> {
  [ANSWERED]: true;
  value: O;
  source?: AiSource;
  latencyMs?: number;
}

/** Lets a handler say where its answer "ran" and how long it took. */
export function answered<O>(value: O, meta: { source?: AiSource; latencyMs?: number } = {}): Answered<O> {
  return { [ANSWERED]: true, value, ...meta };
}

type Reply<K extends TaskName> = TaskIO[K]['out'] | Answered<TaskIO[K]['out']>;
type Handler<K extends TaskName> = (input: TaskIO[K]['in'], opts: RunOpts | undefined) => Reply<K> | Promise<Reply<K>>;

export const CLOUD_REPORT: ReportAi = {
  scores: [
    { dimension: 'clarify', score: 4, evidence: 'Asked about empty input.', atSec: 65 },
    { dimension: 'solve', score: 4, evidence: 'Went straight to the optimal approach.', atSec: 160 },
    { dimension: 'code', score: 4, evidence: 'Correct on the first try.', atSec: 460 },
    { dimension: 'verify', score: 3, evidence: 'Traced one example.', atSec: 420 },
    { dimension: 'communicate', score: 3, evidence: 'Clear plan up front.', atSec: 310 },
  ],
  summary: 'A strong session.',
  sayItBetter: [{ said: 'remember the place', better: 'store the last index', why: 'more natural' }],
  nativeWalkthrough: 'I would keep a sliding window and move the left edge past the repeat.',
  nextTime: 'Try a harder problem.',
};

export class FakeAi implements AiClient {
  readonly calls: { task: TaskName; input: unknown; opts: RunOpts | undefined }[] = [];
  /** Where the on-device tasks "run" unless a handler says otherwise. */
  source: AiSource = 'on_device';
  latencyMs = 500;
  warmUps = 0;
  /** When set, every answered call is recorded, as the real client does. */
  meter: Meter | null = null;
  private readonly handlers = new Map<TaskName, Handler<TaskName>>();

  constructor() {
    this.on('classifyUtterance', () => ({ category: 'thinking', also: [], time: null, space: null, edgeIds: [] }));
    this.on('classifyApproach', () => ({ id: null, quality: 'unclear' }));
    this.on('answerClarification', () => ({ answer: 'Yes, it can be empty.' }));
    this.on('interviewerReply', (input) => ({ text: input.canonical }));
    this.on('pickHint', (input) => ({ text: input.rung }));
    this.on('polishEnglish', () => ({ said: null, better: null, why: null }));
    this.on('howToSay', (input) => ({ say: input.english, alts: [] }));
    this.on('pickFollowUp', (input) => ({ index: input.followUps[0]?.index ?? 0 }));
    this.on('reviewCode', () => ({
      time: 'O(n)', space: 'O(k)', optimal: true, approachId: 'window', quality: [], praise: "Nice, that's clean.",
    }));
    this.on('finalReport', () => CLOUD_REPORT);
    // v0.3 DIRECT_TASKS have no rule: by default they miss as on a machine without the engines.
    this.on('hearTurn', () => { throw new AiMissError('hearTurn', null, 'unavailable', 'no audio model in tests'); });
    this.on('interviewerTurn', () => { throw new AiMissError('interviewerTurn', null, 'unavailable', 'no brain in tests'); });
  }

  /** v0.3: every prepareInterview() call, in order. */
  readonly prepared: BrainNotes[] = [];

  async prepareInterview(notes: BrainNotes): Promise<void> {
    this.prepared.push(notes);
  }

  on<K extends TaskName>(task: K, handler: Handler<K>): this {
    this.handlers.set(task, handler as unknown as Handler<TaskName>);
    return this;
  }

  callsOf<K extends TaskName>(task: K): { input: TaskIO[K]['in']; opts: RunOpts | undefined }[] {
    return this.calls.filter((c) => c.task === task).map((c) => ({ input: c.input as TaskIO[K]['in'], opts: c.opts }));
  }

  tasks(): TaskName[] {
    return this.calls.map((c) => c.task);
  }

  async run<K extends TaskName>(task: K, input: TaskIO[K]['in'], opts?: RunOpts): Promise<AiResult<TaskIO[K]['out']>> {
    this.calls.push({ task, input, opts });
    const handler = this.handlers.get(task) as Handler<K> | undefined;
    if (!handler) throw new AiUnavailableError(task, `no fake answer for ${task}`);
    const reply = await handler(input, opts);
    const tagged = typeof reply === 'object' && reply !== null && ANSWERED in reply
      ? reply as Answered<TaskIO[K]['out']>
      : null;
    const result: AiResult<TaskIO[K]['out']> = {
      value: tagged ? tagged.value : reply as TaskIO[K]['out'],
      task,
      source: tagged?.source ?? (CLOUD_ONLY_TASKS.includes(task) ? 'cloud' : this.source),
      latencyMs: tagged?.latencyMs ?? this.latencyMs,
    };
    this.meter?.record({ t: 0, task, source: result.source, latencyMs: result.latencyMs, ok: true });
    return result;
  }

  // eslint-disable-next-line require-yield
  async* speakStream(): AsyncIterable<SpeechChunk> {
    throw new AiUnavailableError('speak', 'no voice in tests');
  }

  async warmUp(): Promise<void> {
    this.warmUps += 1;
  }
}

export class FakeRunner implements CodeRunner {
  status: RunnerStatus = 'ready';
  lastError: string | null = null;
  readonly runs: { code: string; customInputs: string[] }[] = [];
  readonly judged: string[] = [];
  readonly log: string[] = [];
  runOutcome: RunResult | Error = runResult();
  /** Results for successive judge() calls; the last one repeats. */
  judgeOutcomes: (JudgeResult | Error)[] = [judgeResult()];
  /** When set, judge() waits for it. */
  judgeGate: Deferred<void> | null = null;
  private readonly statusListeners = new Set<(status: RunnerStatus) => void>();

  onStatus(cb: (status: RunnerStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => { this.statusListeners.delete(cb); };
  }

  get statusSubscribers(): number {
    return this.statusListeners.size;
  }

  setStatus(status: RunnerStatus): void {
    this.status = status;
    for (const cb of [...this.statusListeners]) cb(status);
  }

  async preload(): Promise<void> {
    this.log.push('preload');
  }

  async run(code: string, _problem: Problem, customInputs: string[]): Promise<RunResult> {
    this.runs.push({ code, customInputs: [...customInputs] });
    if (this.runOutcome instanceof Error) throw this.runOutcome;
    return this.runOutcome;
  }

  async judge(code: string): Promise<JudgeResult> {
    this.judged.push(code);
    const outcome = this.judgeOutcomes[Math.min(this.judged.length, this.judgeOutcomes.length) - 1];
    if (this.judgeGate) await this.judgeGate.promise;
    if (outcome instanceof Error) throw outcome;
    return outcome ?? judgeResult();
  }

  async validate(): Promise<ProblemValidation> {
    return { ok: true, badTests: [], error: null };
  }

  // ---- v0.3: the syntax check, scriptable for the code-question tests.
  syntax: SyntaxCheck | Error = { ok: true, line: null, message: null };
  /** When set, check() waits for it (a busy worker). */
  checkGate: Deferred<void> | null = null;
  readonly checked: string[] = [];

  async check(code: string): Promise<SyntaxCheck> {
    this.checked.push(code);
    if (this.checkGate) await this.checkGate.promise;
    if (this.syntax instanceof Error) throw this.syntax;
    return this.syntax;
  }

  dispose(): void {
    this.log.push('dispose');
  }
}

export class FakeMeter implements Meter {
  readonly records: CallRecord[] = [];
  private entries: PrivacyEntry[] = [];
  private current: MeterSnapshot = EMPTY_METER;
  private readonly listeners = new Set<() => void>();

  get subscribers(): number {
    return this.listeners.size;
  }

  record(call: CallRecord): void {
    this.records.push(call);
    const key = call.source === 'on_device' ? 'onDevice' : call.source;
    const task = this.current.byTask[call.task] ?? { onDevice: 0, cloud: 0, rule: 0 };
    // As the real meter: the voice is counted apart from cloud inference, but still listed by task.
    const total = call.task === 'speak' ? 'voice' : key;
    this.current = {
      ...this.current,
      [total]: this.current[total] + 1,
      byTask: { ...this.current.byTask, [call.task]: { ...task, [key]: task[key] + 1 } },
    };
    this.notify();
  }

  privacy(entry: PrivacyEntry): void {
    this.entries = [...this.entries, entry];
    this.notify();
  }

  snapshot(): MeterSnapshot {
    return this.current;
  }

  privacyLog(): PrivacyEntry[] {
    return this.entries;
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  reset(): void {
    this.entries = [];
    this.current = EMPTY_METER;
    this.notify();
  }

  private notify(): void {
    for (const cb of [...this.listeners]) cb();
  }
}
