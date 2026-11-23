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

/** Share of model calls that ran on this device, 0–1. Rule-only decisions are not model calls. */
export function onDeviceShare(onDevice: number, cloud: number): number | null {
  const total = onDevice + cloud;
  if (!(total > 0)) return null;
  return onDevice / total;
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

/** '11 / 12 hidden tests passed · too slow on the large input'. */
export function testsLine(v: SolutionVersion): string {
  if (!(v.total > 0)) {
    return v.firstFail ? `The hidden tests could not run · ${v.firstFail}` : 'The hidden tests did not run on this version';
  }
  const parts = [`${v.passed} / ${v.total} hidden tests passed`];
  if (v.tooSlow) parts.push('too slow on the large input');
  if (v.firstFail) parts.push(`first failing case: ${v.firstFail}`);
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

export function sourceLabel(source: Report['source']): string {
  return source === 'cloud' ? 'Full report written in the cloud' : 'Short on-device report (fixed rules, no AI model)';
}

export const TASK_LABELS: Record<TaskName, string> = {
  classifyUtterance: 'Understanding what you said',
  classifyApproach: 'Recognising your approach',
  answerClarification: 'Answering your questions',
  interviewerReply: "Wording the interviewer's replies",
  pickHint: 'Fitting hints',
  polishEnglish: 'English tips',
  howToSay: 'How to say it',
  pickFollowUp: 'Choosing a follow-up',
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
  rule: number;
}

/** Per-task counts with at least one call, busiest first. */
export function taskRows(hybrid: MeterSnapshot): TaskRow[] {
  const rows: TaskRow[] = [];
  for (const task of Object.keys(TASK_LABELS) as TaskName[]) {
    const counts = hybrid.byTask[task];
    if (!counts) continue;
    if (counts.onDevice + counts.cloud + counts.rule <= 0) continue;
    rows.push({ task, label: TASK_LABELS[task], ...counts });
  }
  return rows.sort((a, b) => (b.onDevice + b.cloud + b.rule) - (a.onDevice + a.cloud + a.rule));
}

/** ' · avg 0.6s', or '' when there were no calls to average. */
export function avgSuffix(ms: number | null): string {
  return ms === null || !Number.isFinite(ms) ? '' : ` · avg ${secs(ms)}`;
}
