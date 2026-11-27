// Retrying a cloud task's one model when the cloud is busy (wave 13: never another model). Free-tier
// Gemini on the first real run answered 500 "high demand" or 429 "requests per day limit exceeded",
// and sometimes an 11 s timeout. So a long task gets rounds with backoff, an interactive one a single
// quick retry of a "busy" answer, and a model that is out of daily quota fails at once for the rest
// of this page session. Every failure is logged in one line that never holds the prompt, the
// model's output or anything the candidate said.

import type { AttemptInfo, TaskName } from '@/contracts';
import { ModelError, toModelError } from './port';
import type { Timers } from './port';
import type { Patience } from './router';

/** Told to RunOpts.onAttempt before each cloud try. */
export type { AttemptInfo };

export interface RetryPolicy {
  /** Tries of the model, the first included. */
  rounds: number;
  /** Wait before try 2, 3, … (the last value repeats). */
  backoffMs: readonly number[];
  /** No try starts after this long, and none runs past it; null for no overall limit. */
  budgetMs: number | null;
  /** One more try after a "busy" answer once the rounds are used, after this pause; null for none. */
  quickRetryMs: number | null;
  /** Per try. */
  timeoutMs: number;
}

/** finalReport and generateProblem: nobody is waiting turn by turn, and a failure costs the whole result. */
export const PATIENT_BUDGET_MS = 75_000;
export const PATIENT_BACKOFF_MS: readonly number[] = [2_000, 5_000, 10_000];
const PATIENT_ROUNDS = 4;
/** A try that would get less time than this is not worth starting. */
const MIN_TRY_MS = 4_000;
/** Interactive tasks: one try plus one quick retry of a "busy" answer. */
export const QUICK_RETRY_MS = 700;

export function retryPolicy(patience: Patience, timeoutMs: number): RetryPolicy {
  return patience === 'patient'
    ? { rounds: PATIENT_ROUNDS, backoffMs: PATIENT_BACKOFF_MS, budgetMs: PATIENT_BUDGET_MS, quickRetryMs: null, timeoutMs }
    : { rounds: 1, backoffMs: [], budgetMs: null, quickRetryMs: QUICK_RETRY_MS, timeoutMs };
}

/**
 * What a cloud failure means for the next try of the same model.
 * 'stop': the same request fails the same way again (4xx, no backend, cancelled).
 * 'busy': overloaded or rate limited right now; a later try may work.
 * 'slow': timed out. 'next': unusable answer or dropped connection.
 * 'exhausted': out of daily quota; 'gone': no such model. Both fail the model for this page session.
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

/** One run of a task on its model: counts tries, keeps to the budget, logs and reports each try. */
export class CloudRun {
  private tries = 0;
  private reason = '';
  private readonly startedAt: number;

  constructor(
    private readonly task: TaskName,
    private readonly policy: RetryPolicy,
    private readonly health: ModelHealth,
    private readonly timers: Timers,
    private readonly onAttempt?: (info: AttemptInfo) => void,
  ) {
    this.startedAt = timers.now();
  }

  /**
   * Tries `model` until it answers or the policy says stop; rejects with the last ModelError. A
   * model already out for this page session fails at once, without a request.
   */
  async run<T>(model: string, attempt: (timeoutMs: number) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const out = this.health.why(model);
    if (out !== null) throw new ModelError('unavailable', `${model} is out for now (${out})`);
    let quickLeft = this.policy.quickRetryMs !== null;
    let last: ModelError | null = null;
    for (let round = 0; ; round += 1) {
      if (signal?.aborted) throw new ModelError('aborted', 'cancelled');
      const timeoutMs = this.begin(model);
      // The budget is spent: the last try's failure is the answer.
      if (timeoutMs === null) throw last ?? new ModelError('timeout', 'no time left for a try');
      let error: ModelError;
      try {
        return await attempt(timeoutMs);
      } catch (err) {
        error = toModelError(err);
      }
      last = error;
      const failure = this.failed(model, error);
      if (failure === 'stop' || failure === 'exhausted' || failure === 'gone') throw error;
      let pause: number;
      if (round + 1 < this.policy.rounds) {
        pause = this.policy.backoffMs[Math.min(round, this.policy.backoffMs.length - 1)] ?? 0;
      } else if (quickLeft && failure === 'busy') {
        // High demand often clears in a second.
        quickLeft = false;
        pause = this.policy.quickRetryMs ?? 0;
      } else {
        throw error;
      }
      if (!(await this.pause(pause, signal))) throw new ModelError('aborted', 'cancelled');
    }
  }

  /** Right before a try: the try's timeout, or null when the budget is spent. */
  private begin(model: string): number | null {
    let timeoutMs = this.policy.timeoutMs;
    if (this.policy.budgetMs !== null) {
      const left = this.startedAt + this.policy.budgetMs - this.timers.now();
      if (left < MIN_TRY_MS) return null;
      timeoutMs = Math.min(timeoutMs, left);
    }
    this.tries += 1;
    try {
      this.onAttempt?.({ task: this.task, attempt: this.tries, model, reason: this.reason });
    } catch {
      // Progress for the screen must never cost the answer.
    }
    return timeoutMs;
  }

  /** After a failed try: logs it, remembers a model that is out for the session, classifies it. */
  private failed(model: string, error: ModelError): FailureClass {
    const failure = classifyFailure(error);
    if (error.kind === 'aborted') return failure;
    this.reason = shortReason(error);
    console.warn(`[ai] ${this.task} ${model} ${this.reason}`);
    this.health.note(model, failure, this.reason);
    return failure;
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
