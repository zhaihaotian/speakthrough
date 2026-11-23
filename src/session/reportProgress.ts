// Words for the wait while the cloud writes the report, and for the ways it can fail. Pure.
//
// The cloud can be busy for a minute or more (free-tier models answer "high demand" or run out of
// daily requests), and the AI layer then tries again by itself. The user sees what is going on in
// `report.note`, and a failure is said in plain words, never as a status code.

import { AiUnavailableError } from '@/contracts';

/** After this long without news, say that it is taking a while. */
export const SLOW_AFTER_MS = 20_000;
export const VERY_SLOW_AFTER_MS = 50_000;

// Not "unavailable": every AiUnavailableError says that, whatever the cause.
const BUSY = /high demand|overload|busy|\b50[0234]\b/i;
const LIMIT = /quota|limit exceeded|rate limit|per day|per minute|exhausted|\b429\b/i;
const SLOW = /time[d ]?\s?out|timeout|no answer within|deadline|too long/i;
const NETWORK = /offline|network|failed to fetch|could not be reached/i;

export interface Attempt {
  /** 1 for the first try. */
  attempt: number;
  /** How many tries there will be at most, when the AI layer says so. */
  of: number | null;
  /** Why the previous try failed, as the AI layer worded it ('' when it did not say). */
  reason: string;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.floor(value) : null;
}

function pick(source: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) if (source[key] !== undefined && source[key] !== null) return source[key];
  return undefined;
}

/**
 * Reads what the AI layer reports before each try of a long task. The callback is not in the
 * contract yet, so this accepts the plausible shapes ({ attempt, of | total | max, reason | error |
 * status | message }, or plain numbers) and returns null for anything it cannot read.
 */
export function readAttempt(args: readonly unknown[]): Attempt | null {
  const [first, second] = args;
  if (typeof first === 'number') {
    const attempt = count(first);
    return attempt === null ? null : { attempt, of: count(second), reason: '' };
  }
  if (typeof first !== 'object' || first === null) return null;
  const info = first as Record<string, unknown>;
  const attempt = count(pick(info, ['attempt', 'try', 'n', 'round']));
  if (attempt === null) return null;
  const why = pick(info, ['reason', 'error', 'message', 'status', 'lastError']);
  const reason = why instanceof Error ? why.message : typeof why === 'string' || typeof why === 'number' ? String(why) : '';
  return { attempt, of: count(pick(info, ['of', 'total', 'max', 'attempts', 'rounds'])), reason };
}

/** The note for a try that is about to start; null for the first one (nothing to report yet). */
export function attemptNote(info: Attempt): string | null {
  if (info.attempt <= 1) return null;
  const which = info.of !== null && info.of >= info.attempt ? `${info.attempt} of ${info.of}` : `try ${info.attempt}`;
  if (LIMIT.test(info.reason)) return `A cloud model has reached its usage limit. Trying another way (${which})…`;
  if (BUSY.test(info.reason)) return `The cloud model is busy. Trying again (${which})…`;
  return `The cloud model did not answer. Trying again (${which})…`;
}

/** The note when the AI layer has said nothing: only what the clock shows. */
export function waitingNote(elapsedMs: number): string | null {
  if (elapsedMs >= VERY_SLOW_AFTER_MS) {
    return 'Still waiting for the cloud model. It may be busy; this can take up to two minutes.';
  }
  if (elapsedMs >= SLOW_AFTER_MS) return 'This is taking a while. The cloud model may be busy; still waiting…';
  return null;
}

function tries(attempts: number): string {
  return attempts > 1 ? ` after ${attempts} tries` : '';
}

/**
 * What to tell the user when the report did not come. `attempts`: how many tries the AI layer
 * reported (0 when it reported none).
 */
export function reportErrorText(failure: {
  online: boolean;
  reason: 'timeout' | 'error';
  error?: unknown;
  attempts: number;
}): string {
  const { online, reason, error, attempts } = failure;
  if (!online) return 'You went offline before the report came back. Try again when you are back online.';
  if (reason === 'timeout') return 'The cloud model took too long to write the report. Try again in a minute.';
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (LIMIT.test(message)) {
    return `The cloud model has reached its usage limit for now, so the report was not written${tries(attempts)}. Try again later.`;
  }
  if (BUSY.test(message)) {
    return `The cloud model is busy right now and did not write the report${tries(attempts)}. Try again in a minute.`;
  }
  if (SLOW.test(message)) return 'The cloud model took too long to write the report. Try again in a minute.';
  if (NETWORK.test(message)) return 'The cloud could not be reached. Check your connection and try again.';
  if (error instanceof AiUnavailableError) return `The cloud model is not available right now${tries(attempts)}. Try again in a minute.`;
  return 'The cloud model could not write the report. Try again in a minute.';
}
