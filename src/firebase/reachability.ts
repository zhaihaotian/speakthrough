// "Can a cloud AI call get through right now?", asked by the Setup screen's cloud check.
//
// Every cloud model request carries a limited-use App Check token, so asking App Check for one
// answers the question without a model request: the free tier allows very few of those a day,
// and a check that spent them would take them from the interview itself.

import { codeOf } from './listeners';
import type { Log } from './listeners';
import { singleFlight } from './singleFlight';
import { TimeoutError, withTimeout } from './timeout';
import type { Timers } from './timeout';

/** A token normally arrives in well under a second; a reCAPTCHA script that cannot load never answers. */
export const REACH_TIMEOUT_MS = 8_000;

export interface Reachability {
  /** True when App Check issued a token just now. Never rejects. */
  check(): Promise<boolean>;
}

export interface ReachabilityDeps extends Timers {
  /** The token request; null until the backend has started, and when App Check could not start. */
  issueToken(): (() => Promise<void>) | null;
  online(): boolean;
  log: Log;
}

/**
 * Why no token came, for the console. Only the SDK's code and HTTP status: an error message is
 * never printed from here, so nothing about the App Check exchange can end up in a log.
 */
function reason(err: unknown): string {
  if (err instanceof TimeoutError) return 'no answer in time';
  const code = codeOf(err) || 'unexpected error';
  const data = typeof err === 'object' && err !== null ? (err as { customData?: unknown }).customData : undefined;
  const status = typeof data === 'object' && data !== null ? (data as { httpStatus?: unknown }).httpStatus : undefined;
  return typeof status === 'number' ? `${code}, HTTP ${status}` : code;
}

export function createReachability(deps: ReachabilityDeps): Reachability {
  let lastComplaint = '';

  // Overlapping checks (two screens, a double click on Retry) share one token request.
  const check = singleFlight<boolean>(async () => {
    try {
      const issueToken = deps.issueToken();
      // Not started, or offline: nothing can be reached, and there is nothing new to say about it.
      if (!issueToken || !deps.online()) return false;
      await withTimeout(deps, issueToken(), REACH_TIMEOUT_MS);
      lastComplaint = '';
      return true;
    } catch (err) {
      const complaint = reason(err);
      // Say it once; Retry on the Setup screen must not print the same line again and again.
      if (complaint !== lastComplaint) {
        lastComplaint = complaint;
        deps.log.warn(`[firebase] App Check did not issue a token, so cloud AI calls would be refused (${complaint})`);
      }
      return false;
    }
  });

  return { check };
}
