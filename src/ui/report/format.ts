// Pure helpers shared by the report and the history: nothing here touches the DOM.

import { CHECK_ITEMS, CHECK_LABELS, DIMENSIONS } from '@/contracts';
import type {
  ChecklistRow, Dimension, DimensionScore, InterviewerStyle, MeterSnapshot, Report, SolutionVersion, TaskName,
  TranscriptLine,
} from '@/contracts';
import { secs } from '@/shared/format';

export const PASS_MARK = 2;
export const MAX_SCORE = 4;

/** Called with a second of the interview; the report scrolls its transcript there. */
export type Jump = (sec: number) => void;

/** The line whose time stamp is closest to `sec`. On a tie the earlier line wins. */
export function nearestLine(lines: readonly TranscriptLine[], sec: number): TranscriptLine | null {
  let best: TranscriptLine | null = null;
  let bestGap = Infinity;
  for (const line of lines) {
    const gap = Math.abs(line.t - sec);
    if (gap < bestGap) {
      best = line;
      bestGap = gap;
    }
  }
  return best;
}

/** Scores are 1–4 by contract; a cloud model can still hand back something else. */
export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_SCORE, Math.max(0, Math.round(value)));
}

export function scoreByDimension(scores: readonly DimensionScore[]): Partial<Record<Dimension, DimensionScore>> {
  const out: Partial<Record<Dimension, DimensionScore>> = {};
  for (const s of scores) out[s.dimension] = s;
  return out;
}

/** Dimensions that were scored and are under the pass mark, in display order. */
export function belowPassMark(scores: readonly DimensionScore[]): Dimension[] {
  const byDim = scoreByDimension(scores);
  return DIMENSIONS.filter((d) => {
    const s = byDim[d];
    return s !== undefined && clampScore(s.score) < PASS_MARK;
  });
}

/** Mean of the values that are real scores (above zero); null when there are none. */
export function averageScore(values: readonly number[]): number | null {
  const real = values.filter((v) => Number.isFinite(v) && v > 0);
  if (real.length === 0) return null;
  return real.reduce((sum, v) => sum + v, 0) / real.length;
}

/** Share of model inference calls that ran on this device, 0–1. Voice lines are not in it. */
export function onDeviceShare(onDevice: number, cloud: number): number | null {
  const total = onDevice + cloud;
  if (!(total > 0)) return null;
  return onDevice / total;
}

/** The meter's totals as the report shows them: model inference and the voice, each apart. */
export interface HybridCounts {
  onDevice: number;
  /** Cloud model inference only; never the voice. */
  cloud: number;
  /** Interviewer lines read aloud by the cloud voice. */
  voice: number;
  avgOnDeviceMs: number | null;
  avgCloudMs: number | null;
  /** Mean time to first audio. */
  avgVoiceMs: number | null;
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
const mean = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/**
 * Reads a meter snapshot, including one saved before the voice was counted apart: those have no
 * `voice`, and their `cloud` (and its average latency) still contains the spoken lines.
 */
export function hybridCounts(hybrid: MeterSnapshot): HybridCounts {
  const saved: Partial<MeterSnapshot> = hybrid;
  const base = {
    onDevice: count(saved.onDevice), avgOnDeviceMs: mean(saved.avgOnDeviceMs),
  };
  if (typeof saved.voice === 'number') {
    return {
      ...base, cloud: count(saved.cloud), voice: count(saved.voice),
      avgCloudMs: mean(saved.avgCloudMs), avgVoiceMs: mean(saved.avgVoiceMs),
    };
  }
  const spoken = count(saved.byTask?.speak?.cloud);
  return {
    ...base,
    cloud: Math.max(0, count(saved.cloud) - spoken),
    voice: spoken,
    // The saved average mixed inference with the voice; it cannot be split after the fact.
    avgCloudMs: spoken > 0 ? null : mean(saved.avgCloudMs),
    avgVoiceMs: null,
  };
}

export function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

const DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const DATE_TIME = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
});

function safeFormat(format: Intl.DateTimeFormat, ms: number): string {
  return Number.isFinite(ms) ? format.format(new Date(ms)) : 'Unknown date';
}

/** 'Nov 23, 2026'. English regardless of the browser language: all UI text is English. */
export function formatDate(ms: number): string {
  return safeFormat(DATE, ms);
}

/** 'Nov 23, 2026, 9:40 AM'. */
export function formatDateTime(ms: number): string {
  return safeFormat(DATE_TIME, ms);
}

/** How the interview was run, without naming any company's format. */
export function styleLabel(style: InterviewerStyle): string {
  const format = style.format === 'practice' ? 'untimed practice'
    : style.format === 'meta' ? 'two problems in 40 minutes'
    : 'one problem in 45 minutes';
  const parts = [`${style.strictness} interviewer`, format];
  if (!style.allowRun) parts.push('no Run button');
  return parts.join(' · ');
}

// What the session writes into `firstFail` when no hidden test ran at all (src/session/versions.ts):
// the code did not load, or the runner itself failed. Neither is "a failing case".
const DID_NOT_RUN = /^did not run:\s*/i;
const NOT_TESTED = /^not tested:\s*/i;

/** '13 / 13 hidden tests passed · too slow on the large input'. */
export function testsLine(v: SolutionVersion): string {
  const fail = v.firstFail?.trim() ?? '';
  if (DID_NOT_RUN.test(fail)) {
    return `The code did not run, so no hidden test was tried · ${fail.replace(DID_NOT_RUN, '')}`;
  }
  if (!(v.total > 0)) {
    return fail ? `The hidden tests could not run · ${fail.replace(NOT_TESTED, '')}` : 'The hidden tests did not run on this version';
  }
  const parts = [`${v.passed} / ${v.total} hidden tests passed`];
  if (v.tooSlow) parts.push('too slow on the large input');
  if (fail) parts.push(`first failing case: ${fail}`);
  return parts.join(' · ');
}

export function versionPassed(v: SolutionVersion): boolean {
  return v.total > 0 && v.passed === v.total && !v.tooSlow;
}

/** Checklist items where "who brought it up" says something about the candidate. */
export const WHO_MATTERS: ReadonlySet<ChecklistRow['item']> = new Set([
  'clarify', 'approach', 'complexity', 'edgeCases', 'verify',
]);

/** All seven rows in the fixed order, whatever the report happened to carry. */
export function checklistRows(rows: readonly ChecklistRow[]): ChecklistRow[] {
  return CHECK_ITEMS.map((item) => {
    const row = rows.find((r) => r.item === item);
    return row
      ? { ...row, label: row.label || CHECK_LABELS[item] }
      : { item, label: CHECK_LABELS[item], state: null };
  });
}

export function whoLabel(by: 'candidate' | 'interviewer'): string {
  return by === 'candidate' ? 'unprompted' : 'after being asked';
}

/**
 * The task table's labels, in its order for rows with the same number of calls: the turn tasks
 * (the interviewer, hearing, the clean-up) first, then the English help and the report's.
 */
export const TASK_LABELS: Record<TaskName, string> = {
  interviewerAct: "The interviewer's replies, one per turn",
  hearTurn: 'Hearing your words from the audio',
  refineTurn: 'Clean up your words',
  polishEnglish: 'English tips',
  howToSay: 'How to say it',
  coachTurns: 'English coaching',
  reviewCode: 'Complexity check of your code',
  finalReport: 'Writing this report',
  generateProblem: 'Writing the problem notes',
  speak: 'Interviewer voice',
};

export interface TaskRow {
  task: TaskName;
  label: string;
  onDevice: number;
  cloud: number;
}

/**
 * Per-task counts of model inference with at least one call, busiest first (ties keep the
 * TASK_LABELS order). The voice (`speak`)
 * is left out: it is not inference, and it has its own line.
 */
export function taskRows(hybrid: MeterSnapshot): TaskRow[] {
  const rows: TaskRow[] = [];
  for (const task of Object.keys(TASK_LABELS) as TaskName[]) {
    if (task === 'speak') continue;
    const counts = hybrid.byTask?.[task];
    if (!counts) continue;
    const row = { task, label: TASK_LABELS[task], onDevice: count(counts.onDevice), cloud: count(counts.cloud) };
    if (row.onDevice + row.cloud <= 0) continue;
    rows.push(row);
  }
  return rows.sort((a, b) => (b.onDevice + b.cloud) - (a.onDevice + a.cloud));
}

/** ' · avg 0.6s', or '' when there were no calls to average. */
export function avgSuffix(ms: number | null): string {
  return ms === null || !Number.isFinite(ms) ? '' : ` · avg ${secs(ms)}`;
}

/** '14 voice lines · avg 0.8s to first audio'. */
export function voiceText(counts: HybridCounts): string {
  const avg = avgSuffix(counts.avgVoiceMs);
  return `${plural(counts.voice, 'voice line')}${avg && `${avg} to first audio`}`;
}

/** The sentences under the badges: the share over model inference only, then how the voice is counted. */
export function hybridSentences(counts: HybridCounts): string[] {
  const share = onDeviceShare(counts.onDevice, counts.cloud);
  const out = [share !== null
    ? `${percent(share)} of the AI model calls ran on this device.`
    : 'No AI model calls were recorded for this session.'];
  if (counts.voice > 0) {
    out.push(`A cloud voice read ${counts.voice} of the interviewer's lines aloud; that is counted on its own, not as cloud inference.`);
  }
  return out;
}

// ---------- wave 12: the per-turn English coaching (U1) ----------

/** The coaching card's title (both the per-turn and the old list). */
export const SAY_IT_BETTER_TITLE = 'Say it better · English coaching (not scored)';

/** Rows shown before "Show all N" (wave 12, U1). */
export const COACHING_OPEN_ROWS = 8;

/** The one sentence of an empty per-turn coaching: nothing to improve, or it could not be written. */
export function coachingEmptyText(source: Report['coachingSource']): string {
  return source == null
    ? 'The English coaching could not be written for this session.'
    : 'Nothing you said needed a better wording.';
}

/** Wave 12 (U1): the title of the cloud-written walkthrough, which comes after the coaching. */
export const FLUENT_TITLE = 'A model explanation of the solution';
