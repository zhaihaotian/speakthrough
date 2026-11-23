// The Firestore session document: a SessionSummary and nothing else (scores and metadata; never a
// transcript, never code). Pure checks, shared by the write path and the read path, and kept in
// step with the validator in firestore.rules. No Firebase import here.

import { DIMENSIONS } from '@/contracts';
import type { Dimension, SessionSummary } from '@/contracts';

/** Exactly the fields a session document may hold. firestore.rules lists the same names. */
export const SUMMARY_FIELDS = [
  'id', 'problemId', 'problemTitle', 'startedAt', 'durationSec', 'scores', 'hintsUsed', 'hybrid', 'source',
] as const;

/** The same limits firestore.rules enforces; a document outside them would be denied anyway. */
export const SUMMARY_LIMITS = {
  idLength: 128,
  titleLength: 200,
  /** 2100-01-01 in epoch ms: anything later is a broken clock, not a session. */
  maxStartedAt: 4_102_444_800_000,
  maxDurationSec: 86_400,
  maxHints: 100,
  maxCalls: 100_000,
  maxAvgMs: 600_000,
} as const;

/** Titles are cut to this many characters before upload (well inside the rules' size limit). */
const TITLE_CHARS = 100;

export type SummaryCheck =
  | { ok: true; summary: SessionSummary }
  | { ok: false; problems: string[] };

type Dict = Record<string, unknown>;

function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumberIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isIntIn(value: unknown, min: number, max: number): value is number {
  return isNumberIn(value, min, max) && Number.isInteger(value);
}

/** Firestore stores -0 as a double, which the rules' `is int` check refuses. */
function int(value: number): number {
  return value === 0 ? 0 : value;
}

/** A string that can name a session document (what the Firestore SDK accepts as one path segment). */
export function isDocId(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.length <= SUMMARY_LIMITS.idLength
    && !value.includes('/') && value !== '.' && value !== '..' && !/^__.*__$/.test(value);
}

/**
 * Checks a value against the session-document schema and returns a clean copy holding only the
 * nine summary fields. Anything else on the input (a transcript, code) is left behind.
 */
export function checkSummary(value: unknown): SummaryCheck {
  if (!isDict(value)) return { ok: false, problems: ['not an object'] };
  const problems: string[] = [];
  const L = SUMMARY_LIMITS;

  if (!isDocId(value.id)) problems.push('id');
  if (typeof value.problemId !== 'string' || value.problemId === '' || value.problemId.length > L.idLength) {
    problems.push('problemId');
  }
  const title = typeof value.problemTitle === 'string'
    ? [...value.problemTitle.trim()].slice(0, TITLE_CHARS).join('')
    : '';
  if (title === '') problems.push('problemTitle');
  if (!isNumberIn(value.startedAt, 1, L.maxStartedAt)) problems.push('startedAt');
  if (!isNumberIn(value.durationSec, 0, L.maxDurationSec)) problems.push('durationSec');

  const scores = {} as Record<Dimension, number>;
  const rawScores = isDict(value.scores) ? value.scores : {};
  for (const dimension of DIMENSIONS) {
    const score = rawScores[dimension];
    if (isIntIn(score, 1, 4)) scores[dimension] = score;
    else problems.push(`scores.${dimension}`);
  }

  if (!isIntIn(value.hintsUsed, 0, L.maxHints)) problems.push('hintsUsed');

  const hybrid = isDict(value.hybrid) ? value.hybrid : {};
  if (!isIntIn(hybrid.onDevice, 0, L.maxCalls)) problems.push('hybrid.onDevice');
  if (!isIntIn(hybrid.cloud, 0, L.maxCalls)) problems.push('hybrid.cloud');
  const avg = hybrid.avgOnDeviceMs;
  if (avg !== null && !isNumberIn(avg, 0, L.maxAvgMs)) problems.push('hybrid.avgOnDeviceMs');

  if (value.source !== 'cloud' && value.source !== 'local') problems.push('source');

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    summary: {
      id: value.id as string,
      problemId: value.problemId as string,
      problemTitle: title,
      startedAt: value.startedAt as number,
      durationSec: value.durationSec as number,
      scores,
      hintsUsed: int(value.hintsUsed as number),
      hybrid: {
        onDevice: int(hybrid.onDevice as number),
        cloud: int(hybrid.cloud as number),
        avgOnDeviceMs: avg as number | null,
      },
      source: value.source as SessionSummary['source'],
    },
  };
}

/** What to write for a summary, or the list of fields that make it unfit to upload. */
export function summaryToDoc(summary: SessionSummary): SummaryCheck {
  return checkSummary(summary);
}

/** A stored document back to a SessionSummary; null when it is not one. The document id wins. */
export function summaryFromDoc(id: string, data: unknown): SessionSummary | null {
  if (!isDict(data)) return null;
  const checked = checkSummary({ ...data, id });
  return checked.ok ? checked.summary : null;
}
