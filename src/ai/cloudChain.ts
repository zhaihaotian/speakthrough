// Walking the cloud model chain when the cloud is busy. Free-tier Gemini on the first real run:
// the strong model answered 500 "high demand", the next one 429 "requests per day limit exceeded",
// the light one usually in 0.6–5 s but sometimes 500 or an 11 s timeout. So one pass over the
// chain is not enough for the report, and a model that is out of daily quota is not asked again
// in this page session. Every failure is logged in one line that never holds the prompt, the
// model's output or anything the candidate said.

import type { AttemptInfo, TaskName } from '@/contracts';
import { ModelError, toModelError } from './port';
import type { Timers } from './port';

/** Told to RunOpts.onAttempt before each cloud try. */
export type { AttemptInfo };

export interface WalkPolicy {
  /** Passes over the chain. */
  rounds: number;
  /** Wait before round 2, 3, … (the last value repeats). */
  backoffMs: readonly number[];
  /** No try starts after this long, and none runs past it; null for no overall limit. */
  budgetMs: number | null;
  /** One more try of the first model that failed fast with "busy", after this pause; null for none. */
  quickRetryMs: number | null;
  /** Per try. */
  timeoutMs: number;
}

/** finalReport and generateProblem: nobody is waiting turn by turn, and a failure costs the whole report. */
export const STRONG_BUDGET_MS = 75_000;
export const STRONG_BACKOFF_MS: readonly number[] = [2_000, 5_000, 10_000];
const STRONG_ROUNDS = 4;
/** A try that would get less time than this is not worth starting. */
const MIN_TRY_MS = 4_000;
/** Interactive tasks: one pass plus one quick retry of a model that said "busy" at once. */
export const QUICK_RETRY_MS = 700;

export function strongPolicy(timeoutMs: number): WalkPolicy {
  return { rounds: STRONG_ROUNDS, backoffMs: STRONG_BACKOFF_MS, budgetMs: STRONG_BUDGET_MS, quickRetryMs: null, timeoutMs };
}

export function interactivePolicy(timeoutMs: number): WalkPolicy {
  return { rounds: 1, backoffMs: [], budgetMs: null, quickRetryMs: QUICK_RETRY_MS, timeoutMs };
}

/**
 * What a cloud failure means for the rest of the walk.
 * 'stop': the same request fails the same way on every model (4xx, no backend, cancelled).
 * 'busy': overloaded or rate limited right now; another model or a later try may work.
 * 'slow': timed out. 'next': unusable answer or dropped connection.
 * 'exhausted': out of daily quota; 'gone': no such model. Both skip the model for this page session.
 */
export type FailureClass = 'stop' | 'busy' | 'slow' | 'next' | 'exhausted' | 'gone';

const DAILY_LIMIT = /per[\s_-]?day|daily/i;
const HIGH_DEMAND = /high demand|overload/i;

export function classifyFailure(error: ModelError): FailureClass {
  switch (error.kind) {
    case 'aborted':
    case 'unavailable':
    case 'busy':
      return 'stop';
    case 'http': {
      const status = error.status ?? 0;
      if (status === 429) return DAILY_LIMIT.test(error.message) ? 'exhausted' : 'busy';
      if (status === 404) return 'gone';
      if (status >= 500) return 'busy';
      return 'stop';
    }
    case 'timeout':
      return 'slow';
    default:
      return 'next';
  }
}

/**
 * "500 high demand", "429 daily limit exceeded", "timeout": a status and a few fixed words. The
 * server's own message is not repeated: it is not ours to vouch for what it contains.
 */
export function shortReason(error: ModelError): string {
  if (error.kind === 'http') {
    const status = error.status ?? 0;
    if (status === 429) return DAILY_LIMIT.test(error.message) ? '429 daily limit exceeded' : '429 rate limited';
    if (status === 404) return '404 model not found';
    if (status >= 500) return `${status} ${HIGH_DEMAND.test(error.message) ? 'high demand' : 'server error'}`;
    if (status === 401 || status === 403) return `${status} not allowed (App Check or API key)`;
    return `${status} request refused`;
  }
  const words: Record<ModelError['kind'], string> = {
    http: 'request failed', timeout: 'no answer in time', aborted: 'cancelled', network: 'could not be reached', device: 'on-device error',
    unavailable: 'not available', blocked: 'empty or blocked answer', bad_output: 'unusable answer', busy: 'busy', unknown: 'failed',
  };
  return `${error.kind} ${words[error.kind]}`;
}

/** Models that cannot answer for the rest of this page session (daily quota spent, no such model). */
export class ModelHealth {
  private readonly out = new Map<string, string>();

  usable(model: string): boolean {
    return !this.out.has(model);
  }

  /** Why the model is skipped, or null. */
  why(model: string): string | null {
    return this.out.get(model) ?? null;
  }

  note(model: string, failure: FailureClass, reason: string): void {
    if (failure === 'exhausted' || failure === 'gone') this.out.set(model, reason);
  }
}

interface TraceSink {
  lastCloudModel?: string;
  lastError?: ModelError;
}

/** One run's walk over the chain: counts tries, keeps to the budget, logs and reports each try. */
export class CloudRun {
  private tries = 0;
  private reason = '';
  private readonly startedAt: number;
  /** Models that failed fast with "busy", in order: candidates for the quick retry. */
  private readonly busy: string[] = [];
  /** A failure since the last round that a later round may get past. */
  private retryable = false;

  constructor(
    private readonly task: TaskName,
    private readonly policy: WalkPolicy,
    private readonly health: ModelHealth,
    private readonly timers: Timers,
    private readonly trace: TraceSink,
    private readonly onAttempt?: (info: AttemptInfo) => void,
  ) {
    this.startedAt = timers.now();
  }

  usable(model: string): boolean {
    return this.health.usable(model);
  }

  /** Call right before a cloud try. The try's timeout, or null when the budget is spent. */
  begin(model: string): number | null {
    let timeoutMs = this.policy.timeoutMs;
    if (this.policy.budgetMs !== null) {
      const left = this.startedAt + this.policy.budgetMs - this.timers.now();
      if (left < MIN_TRY_MS) return null;
      timeoutMs = Math.min(timeoutMs, left);
    }
    this.tries += 1;
    this.trace.lastCloudModel = model;
    try {
      this.onAttempt?.({ task: this.task, attempt: this.tries, model, reason: this.reason });
    } catch {
      // Progress for the screen must never cost the answer.
    }
    return timeoutMs;
  }

  /** Call after a cloud try failed. Logs it, remembers a model that is out for the session, classifies it. */
  failed(model: string, err: unknown): FailureClass {
    const error = toModelError(err);
    this.trace.lastError = error;
    const failure = classifyFailure(error);
    if (error.kind === 'aborted') return failure;
    this.reason = shortReason(error);
    console.warn(`[ai] ${this.task} ${model} ${this.reason}`);
    this.health.note(model, failure, this.reason);
    if (failure === 'busy' && !this.busy.includes(model)) this.busy.push(model);
    if (failure === 'busy' || failure === 'slow' || failure === 'next') this.retryable = true;
    return failure;
  }

  /**
   * Tries `models` from index `from` (the ones before it were already tried by the caller), in
   * rounds, until one answers. Null when none did; `trace` then holds the last failure.
   */
  async walk<T>(models: readonly string[], from: number, attempt: (model: string, timeoutMs: number) => Promise<T>, signal?: AbortSignal): Promise<T | null> {
    const { rounds, backoffMs, quickRetryMs } = this.policy;
    for (let round = 0; round < Math.max(1, rounds); round += 1) {
      if (round > 0) {
        // Only a failure that may pass (busy, slow, unusable answer) is worth another round.
        if (!this.retryable) break;
        this.retryable = false;
        const pause = backoffMs[Math.min(round - 1, backoffMs.length - 1)] ?? 0;
        if (!(await this.pause(pause, signal))) return null;
      }
      for (let i = round === 0 ? from : 0; i < models.length; i += 1) {
        const model = models[i];
        if (model === undefined || !this.usable(model)) continue;
        if (signal?.aborted) return null;
        const timeoutMs = this.begin(model);
        if (timeoutMs === null) return null;
        try {
          return await attempt(model, timeoutMs);
        } catch (err) {
          if (this.failed(model, err) === 'stop') return null;
        }
      }
    }
    if (this.tries === 0) this.noModelLeft(models);
    if (quickRetryMs === null) return null;
    // One more try of a model that refused at once with "busy": high demand often clears in a second.
    const model = this.busy.find((m) => this.usable(m));
    if (model === undefined || signal?.aborted) return null;
    if (!(await this.pause(quickRetryMs, signal))) return null;
    const timeoutMs = this.begin(model);
    if (timeoutMs === null) return null;
    try {
      return await attempt(model, timeoutMs);
    } catch (err) {
      this.failed(model, err);
      return null;
    }
  }

  /** Every model in the chain is out for this session: say so instead of "no model configured". */
  noModelLeft(models: readonly string[]): void {
    const reasons = models.map((m) => this.health.why(m)).filter((why): why is string => why !== null);
    if (reasons.length > 0 && reasons.length === models.length) {
      this.trace.lastError = new ModelError('unavailable', `every cloud model is out for now (${[...new Set(reasons)].join(', ')})`);
    }
  }

  /** Waits `ms`; false when the caller cancelled meanwhile. */
  private pause(ms: number, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    if (ms <= 0) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const onAbort = (): void => { cancel(); resolve(false); };
      const cancel = this.timers.setTimer(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve(true);
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}
