// Pure report assembly: the exact report request, and cloud Gemini's part of the report (scores,
// coaching) joined with the facts of the session (checklist, versions, follow-ups, call counts).

import { CHECK_ITEMS, CHECK_LABELS, DIMENSIONS } from '@/contracts';
import type {
  Checklist, ChecklistRow, CoachTip, Dimension, DimensionScore, HowToSayEntry, InterviewerStyle, MeterSnapshot,
  Problem, Report, ReportAi, ReportInput, SolutionVersion, TranscriptLine,
} from '@/contracts';
import type { Coaching } from './coaching';

/** Most rewrites a report lists (SPEC 4.8: the top five). */
const MAX_SAY_IT_BETTER = 5;

export interface ReportFacts {
  id: string;
  problem: Pick<Problem, 'id' | 'title' | 'statement' | 'source'>;
  /** Epoch ms. */
  startedAt: number;
  durationSec: number;
  style: InterviewerStyle;
  lines: TranscriptLine[];
  checklist: Checklist;
  versions: SolutionVersion[];
  /** Follow-up questions that were asked, in order. */
  followUps: string[];
  /** Every coach tip, shown live or not. */
  tips: CoachTip[];
  meter: MeterSnapshot;
  selfAssessment: string | null;
  /** Wave 12, S5: the per-turn coaching once it is known; absent or null while it is being written. */
  coaching?: Coaching | null;
}

export function checklistRows(checklist: Checklist): ChecklistRow[] {
  return CHECK_ITEMS.map((item) => ({ item, label: CHECK_LABELS[item], state: checklist[item] ?? null }));
}

export function howToSayEntries(tips: CoachTip[]): HowToSayEntry[] {
  return tips
    .filter((tip) => tip.kind === 'howto')
    .map((tip) => ({ zh: tip.zh ?? '', en: tip.better, alts: [...tip.alts], atSec: tip.t }));
}

function phrasingTips(tips: CoachTip[]): (CoachTip & { said: string })[] {
  return tips.filter((tip): tip is CoachTip & { said: string } => tip.kind === 'tip' && tip.said !== null);
}

/** Exactly what `finalReport` sends. */
export function buildReportInput(facts: ReportFacts): ReportInput {
  const transcript: ReportInput['transcript'] = [];
  for (const line of facts.lines) {
    // System notes are not conversation.
    if (line.who === 'system') continue;
    transcript.push({ t: line.t, who: line.who, text: line.text });
  }
  return {
    problem: { title: facts.problem.title, statement: facts.problem.statement },
    durationSec: facts.durationSec,
    style: facts.style,
    transcript,
    checklist: CHECK_ITEMS.map((item) => ({ item, state: facts.checklist[item] ?? null })),
    hintsUsed: facts.checklist.hintsUsed,
    solutions: facts.versions.map(({ version, atSec, code, passed, total, tooSlow, firstFail }) => ({
      version, atSec, code, passed, total, tooSlow, firstFail,
    })),
    // How-to-say cards are not in here: only "You said → Try" tips.
    tips: phrasingTips(facts.tips).map((tip) => ({ said: tip.said, better: tip.better })),
    selfAssessment: facts.selfAssessment,
  };
}

function sessionFacts(facts: ReportFacts): Omit<Report, keyof ReportAi | 'source'> {
  return {
    id: facts.id,
    problemId: facts.problem.id,
    problemTitle: facts.problem.title,
    startedAt: facts.startedAt,
    durationSec: facts.durationSec,
    style: facts.style,
    checklist: checklistRows(facts.checklist),
    hintsUsed: facts.checklist.hintsUsed,
    solutions: facts.versions.map((v) => ({ ...v })),
    followUps: [...facts.followUps],
    howToSay: howToSayEntries(facts.tips),
    hybrid: facts.meter,
    selfAssessment: facts.selfAssessment,
    // Absent while it is being written (the report screen then shows the older list).
    ...(facts.coaching ? {
      turnCoaching: facts.coaching.items.map((item) => ({ ...item })),
      coachingSource: facts.coaching.source,
    } : {}),
  };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function score(given: readonly DimensionScore[], dimension: Dimension, durationSec: number): DimensionScore {
  const raw = given.find((s) => s?.dimension === dimension);
  if (!raw || !Number.isFinite(raw.score)) throw new Error(`the report has no ${dimension} score`);
  const at = typeof raw.atSec === 'number' && Number.isFinite(raw.atSec) ? Math.min(Math.max(0, Math.round(raw.atSec)), durationSec) : null;
  return { dimension, score: raw.score, evidence: text(raw.evidence), atSec: at };
}

/**
 * The report: cloud Gemini's scores and coaching as it wrote them, with every factual field filled
 * in from this session. Throws when the answer lacks a score or the summary (shown as an error
 * with Retry).
 */
export function mergeCloudReport(ai: ReportAi, facts: ReportFacts): Report {
  const given = Array.isArray(ai.scores) ? ai.scores : [];
  const scores = DIMENSIONS.map((dimension) => score(given, dimension, facts.durationSec));
  const summary = text(ai.summary);
  if (summary === '') throw new Error('the report has no summary');
  const rewrites = (Array.isArray(ai.sayItBetter) ? ai.sayItBetter : [])
    .filter((r) => text(r?.said) !== '' && text(r?.better) !== '')
    .slice(0, MAX_SAY_IT_BETTER)
    .map((r) => ({ said: text(r.said), better: text(r.better), why: text(r.why) || null }));
  return {
    ...sessionFacts(facts),
    source: 'cloud',
    scores,
    summary,
    sayItBetter: rewrites,
    nativeWalkthrough: text(ai.nativeWalkthrough),
    nextTime: text(ai.nextTime),
  };
}
