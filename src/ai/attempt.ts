// One model call with a deadline. The SDK does not time out an on-device prompt, and a hung
// promise must not hang the interview, so the race is ours: on timeout or cancel the call's
// AbortSignal fires and the promise settles at once, whether or not the backend reacts.

import { ModelError, toModelError } from './port';
import type { GenerateRequest, GenerateResult, ModelPort, Timers } from './port';

export function callModel(
  port: ModelPort,
  request: Omit<GenerateRequest, 'signal'>,
  timers: Timers,
  outer?: AbortSignal,
): Promise<GenerateResult> {
  if (outer?.aborted) return Promise.reject(new ModelError('aborted', 'cancelled before the call started'));
  const controller = new AbortController();
  return new Promise<GenerateResult>((resolve, reject) => {
    let settled = false;
    let cancelTimer: () => void = () => {};
    const settle = (finish: () => void): void => {
      if (settled) return;
      settled = true;
      cancelTimer();
      outer?.removeEventListener('abort', onAbort);
      finish();
    };
    const onAbort = (): void => {
      controller.abort();
      settle(() => reject(new ModelError('aborted', 'cancelled')));
    };
    cancelTimer = timers.setTimer(() => {
      controller.abort();
      settle(() => reject(new ModelError('timeout', `no answer within ${Math.round(request.timeoutMs)} ms`)));
    }, request.timeoutMs);
    outer?.addEventListener('abort', onAbort, { once: true });
    let pending: Promise<GenerateResult>;
    try {
      pending = port.generate({ ...request, signal: controller.signal });
    } catch (err) {
      settle(() => reject(toModelError(err)));
      return;
    }
    // Both handlers stay attached after a timeout, so a late rejection is never unhandled.
    pending.then(
      (result) => settle(() => resolve(result)),
      (err: unknown) => settle(() => reject(toModelError(err))),
    );
  });
}

/** Resolves with `fallback` when the promise takes longer than `ms`. Never rejects on timeout. */
export function withDeadline<T, F>(promise: Promise<T>, ms: number, timers: Timers, fallback: F): Promise<T | F> {
  return new Promise<T | F>((resolve, reject) => {
    let settled = false;
    const cancel = timers.setTimer(() => {
      if (settled) return;
      settled = true;
      resolve(fallback);
    }, ms);
    promise.then(
      (value) => { if (!settled) { settled = true; cancel(); resolve(value); } },
      (err: unknown) => { if (!settled) { settled = true; cancel(); reject(err instanceof Error ? err : new Error(String(err))); } },
    );
  });
}
