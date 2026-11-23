// History data: full sessions saved in this browser, merged by id with the score summaries
// that sync across devices. Pure, so the merge rules are tested without a DOM.

import { DIMENSIONS } from '@/contracts';
import type { Dimension, SessionRecord, SessionSummary } from '@/contracts';
import { averageScore, clampScore, hybridCounts } from '@/ui/report/format';

export type Scores = Record<Dimension, number>;

export interface HistoryEntry {
  id: string;
  problemId: string;
  problemTitle: string;
  /** Epoch ms. */
  startedAt: number;
  durationSec: number;
  /** 0 on a dimension means it was not scored. Null: no report here and nothing synced. */
  scores: Scores | null;
  /** Mean of the scored dimensions. */
  average: number | null;
  hintsUsed: number;
  hybrid: { onDevice: number; cloud: number; avgOnDeviceMs: number | null } | null;
  source: 'cloud' | 'local' | null;
  /** The full session, when it is saved in this browser. */
  record: SessionRecord | null;
  /** A score summary of this session exists in the synced history. */
  synced: boolean;
}

function scoresOf(values: Partial<Record<Dimension, number>>): Scores {
  const out: Scores = { clarify: 0, solve: 0, code: 0, verify: 0, communicate: 0 };
  for (const d of DIMENSIONS) out[d] = clampScore(values[d] ?? 0);
  return out;
}

function withAverage(scores: Scores | null): number | null {
  return scores ? averageScore(DIMENSIONS.map((d) => scores[d])) : null;
}

function fromSummary(summary: SessionSummary): HistoryEntry {
  const scores = scoresOf(summary.scores);
  return {
    id: summary.id,
    problemId: summary.problemId,
    problemTitle: summary.problemTitle,
    startedAt: summary.startedAt,
    durationSec: summary.durationSec,
    scores,
    average: withAverage(scores),
    hintsUsed: summary.hintsUsed,
    hybrid: summary.hybrid,
    source: summary.source,
    record: null,
    synced: true,
  };
}

/** The row facts a saved report carries; null when there is no report or it cannot be read. */
function reportFacts(record: SessionRecord): Pick<HistoryEntry, 'scores' | 'hintsUsed' | 'hybrid' | 'source'> | null {
  const report = record.report;
  if (!report) return null;
  try {
    // Model inference only, as the report card counts it (the voice is not in `cloud`).
    const { onDevice, cloud, avgOnDeviceMs } = hybridCounts(report.hybrid);
    return {
      scores: scoresOf(Object.fromEntries(report.scores.map((s) => [s.dimension, s.score]))),
      hintsUsed: report.hintsUsed,
      hybrid: { onDevice, cloud, avgOnDeviceMs },
      source: report.source,
    };
  } catch {
    // A record written by an older build: keep the row (so it can be opened or deleted), without scores.
    return null;
  }
}

function fromRecord(record: SessionRecord, summary: SessionSummary | undefined): HistoryEntry {
  // The record on this device is the full truth. Its synced summary only fills in for a
  // record that was saved without a (readable) report.
  const own = reportFacts(record);
  const fallback = summary ? fromSummary(summary) : null;
  const scores = own?.scores ?? fallback?.scores ?? null;
  return {
    id: record.id,
    problemId: record.problemId,
    problemTitle: record.problemTitle,
    startedAt: record.startedAt,
    durationSec: record.durationSec,
    scores,
    average: withAverage(scores),
    hintsUsed: own?.hintsUsed ?? record.checklist?.hintsUsed ?? fallback?.hintsUsed ?? 0,
    hybrid: own?.hybrid ?? fallback?.hybrid ?? null,
    source: own?.source ?? fallback?.source ?? null,
    record,
    synced: summary !== undefined,
  };
}

/** One entry per session id, newest first. */
export function mergeHistory(records: readonly SessionRecord[], summaries: readonly SessionSummary[]): HistoryEntry[] {
  const summaryById = new Map(summaries.map((s) => [s.id, s]));
  const entries = new Map<string, HistoryEntry>();
  for (const record of records) entries.set(record.id, fromRecord(record, summaryById.get(record.id)));
  for (const summary of summaries) {
    if (!entries.has(summary.id)) entries.set(summary.id, fromSummary(summary));
  }
  return [...entries.values()].sort((a, b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id));
}

export interface TrendPoint {
  id: string;
  startedAt: number;
  problemTitle: string;
  average: number;
}

/** Scored sessions, oldest first, capped to the most recent `max`. */
export function trendPoints(entries: readonly HistoryEntry[], max = 20): TrendPoint[] {
  const points: TrendPoint[] = [];
  for (const e of entries) {
    if (e.average !== null) points.push({ id: e.id, startedAt: e.startedAt, problemTitle: e.problemTitle, average: e.average });
  }
  return points.sort((a, b) => a.startedAt - b.startedAt).slice(-max);
}
