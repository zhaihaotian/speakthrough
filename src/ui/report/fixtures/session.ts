// Session-level fixtures built on the report fixtures: the upload payload, saved records,
// synced summaries and SessionView snapshots for every report state.

import { DEFAULT_STYLE, EMPTY_METER } from '@/contracts';
import type {
  Checklist, PublicProblem, Report, ReportInput, ReportState, SessionRecord, SessionSummary, SessionView,
  TranscriptLine,
} from '@/contracts';
import { CLOUD_REPORT_A, CLOUD_REPORT_B, LOCAL_REPORT_A, PROBLEM_ID, PROBLEM_TITLE } from './reports';
import { LINES_A, LINES_B } from './transcripts';

export const PROBLEM: PublicProblem = {
  id: PROBLEM_ID,
  title: PROBLEM_TITLE,
  difficulty: 'medium',
  topics: ['strings', 'sliding window'],
  source: 'bank',
  statement: 'Given a string `s`, return the length of the longest contiguous substring in which no character appears more than once.',
  spoken: 'given a string, find the length of the longest substring with no repeating characters.',
  examples: [
    { args: ['abcbde'], expected: 4, input: '"abcbde"', output: '4', explain: '"cbde" has four different characters.' },
    { args: ['zzzz'], expected: 1, input: '"zzzz"', output: '1' },
  ],
  entry: 'def length_of_longest_substring(s: str) -> int',
  functionName: 'length_of_longest_substring',
  starterCode: 'def length_of_longest_substring(s: str) -> int:\n    pass\n',
  compare: 'exact',
  speechPhrases: ['sliding window', 'hash map'],
};

/** Exactly what the session would upload for `report`: the spoken lines, the versions, the checklist. */
export function payloadFor(report: Report, lines: readonly TranscriptLine[]): ReportInput {
  return {
    problem: { title: report.problemTitle, statement: PROBLEM.statement },
    durationSec: report.durationSec,
    style: report.style,
    transcript: lines.flatMap((l) => (l.who === 'system' ? [] : [{ t: l.t, who: l.who, text: l.text }])),
    checklist: report.checklist.map((row) => ({ item: row.item, state: row.state })),
    hintsUsed: report.hintsUsed,
    solutions: report.solutions.map(({ label: _label, ...rest }) => rest),
    tips: report.sayItBetter.slice(0, 1).map(({ said, better }) => ({ said, better })),
    selfAssessment: report.selfAssessment,
  };
}

export const PAYLOAD_A: ReportInput = payloadFor(CLOUD_REPORT_A, LINES_A);

function checklistOf(report: Report): Checklist {
  const out: Checklist = { hintsUsed: report.hintsUsed, stuckSec: 0 };
  for (const row of report.checklist) if (row.state) out[row.item] = row.state;
  return out;
}

export function recordFor(report: Report, lines: TranscriptLine[]): SessionRecord {
  return {
    id: report.id,
    problemId: report.problemId,
    problemTitle: report.problemTitle,
    startedAt: report.startedAt,
    durationSec: report.durationSec,
    style: report.style,
    lines,
    tips: [],
    versions: report.solutions,
    checklist: checklistOf(report),
    moves: [],
    reportInput: report.source === 'local' ? payloadFor(report, lines) : null,
    report,
  };
}

export const RECORD_A: SessionRecord = recordFor(CLOUD_REPORT_A, LINES_A);
export const RECORD_B: SessionRecord = recordFor(CLOUD_REPORT_B, LINES_B);
export const RECORD_A_LOCAL: SessionRecord = recordFor(LOCAL_REPORT_A, LINES_A);

export function summaryFor(report: Report): SessionSummary {
  const scores = { clarify: 0, solve: 0, code: 0, verify: 0, communicate: 0 };
  for (const s of report.scores) scores[s.dimension] = s.score;
  return {
    id: report.id,
    problemId: report.problemId,
    problemTitle: report.problemTitle,
    startedAt: report.startedAt,
    durationSec: report.durationSec,
    scores,
    hintsUsed: report.hintsUsed,
    hybrid: { onDevice: report.hybrid.onDevice, cloud: report.hybrid.cloud, avgOnDeviceMs: report.hybrid.avgOnDeviceMs },
    source: report.source,
  };
}

/** A session practiced in another browser: only its scores were synced. */
export const SUMMARY_ELSEWHERE: SessionSummary = {
  id: 'session-elsewhere',
  problemId: 'two-sum',
  problemTitle: 'Two Sum',
  startedAt: Date.UTC(2026, 10, 15, 14, 0),
  durationSec: 1500,
  scores: { clarify: 2, solve: 3, code: 3, verify: 2, communicate: 2 },
  hintsUsed: 2,
  hybrid: { onDevice: 0, cloud: 31, avgOnDeviceMs: null },
  source: 'cloud',
};

export interface ViewOptions {
  state: ReportState;
  payload?: ReportInput | null;
  report?: Report | null;
  error?: string | null;
  /** Progress text while generating (the cloud may take several attempts). */
  note?: string | null;
  lines?: TranscriptLine[];
  offline?: boolean;
}

/** A finished session as the report screen sees it. */
export function viewFor(options: ViewOptions): SessionView {
  const lines = options.lines ?? LINES_A;
  const report = options.report ?? null;
  return {
    id: report?.id ?? 'session-a',
    status: options.state === 'ready' || options.state === 'deferred' ? 'ended' : 'finishing',
    problem: PROBLEM,
    style: DEFAULT_STYLE,
    elapsedSec: report?.durationSec ?? CLOUD_REPORT_A.durationSec,
    totalSec: 45 * 60,
    mic: 'off',
    liveCaption: '',
    speechLocal: true,
    voiceMuted: false,
    lines,
    tips: [],
    hints: { used: report?.hintsUsed ?? 0, max: 5, lastText: null },
    code: report?.solutions.at(-1)?.code ?? '',
    version: report?.solutions.length ?? 1,
    runner: 'ready',
    running: false,
    judging: false,
    runResult: null,
    customInputs: [],
    meter: report?.hybrid ?? { ...EMPTY_METER, onDevice: 15, cloud: 1, avgOnDeviceMs: 600, avgCloudMs: 3000 },
    privacyLog: [],
    offline: options.offline ?? false,
    onDevice: 'available',
    cloudMode: false,
    headphones: false,
    wrapUp: true,
    debug: { enabled: false, checklist: { hintsUsed: 0, stuckSec: 0 }, notes: null, lastJudge: null, lastMove: null },
    report: {
      state: options.state,
      payload: options.payload === undefined ? null : options.payload,
      report,
      error: options.error ?? null,
      note: options.note ?? null,
    },
  };
}
