// Pure report assembly: the exact report request, and cloud Gemini's part of the report (scores,
// coaching) joined with the facts of the session (checklist, versions, follow-ups, call log).

import { CHECK_ITEMS, CHECK_LABELS, DIMENSIONS } from '@/contracts';
import type {
  Checklist, ChecklistRow, CoachTip, Dimension, DimensionScore, HowToSayEntry, InterviewerStyle, MeterSnapshot,
  Problem, Report, ReportAi, ReportInput, SolutionVersion, TranscriptLine,
} from '@/contracts';
import type { Coaching } from './coaching';

/** Most rewrites a report lists (SPEC 4.8: the top five). */
const MAX_SAY_IT_BETTER = 5;

/** What was sent to the cloud during the session. Every field is recorded, none is assumed. */
export interface CloudFacts {
  /** Versions the cloud complexity check answered for (code and problem certainly left the device). */
  reviewedVersions: number[];
  /** Versions whose check was attempted without an answer (may or may not have left the device). */
  unansweredReviews: number[];
  /** The report request: not made, answered, or attempted without an answer. */
  report: 'none' | 'sent' | 'unanswered';
  /** Interviewer lines the Speaker reported as read aloud by the cloud voice. */
  cloudVoiceLines: number;
  /** Wave 12, S5: the coaching request sent with the report: not made, answered, or attempted without an answer. Absent = 'none'. */
  coaching?: 'none' | 'sent' | 'unanswered';
}

export interface ReportFacts {
  id: string;
  problem: Pick<Problem, 'id' | 'title' | 'statement' | 'source'>;
  /** Epoch ms. */
  startedAt: number;
  durationSec: number;
  style: InterviewerStyle;
  lines: TranscriptLine[];
  /** Lines that were private requests for English help: never uploaded. */
  privateLineIds: ReadonlySet<string>;
  checklist: Checklist;
  versions: SolutionVersion[];
  /** Follow-up questions that were asked, in order. */
  followUps: string[];
  /** Every coach tip, shown live or not. */
  tips: CoachTip[];
  meter: MeterSnapshot;
  selfAssessment: string | null;
  cloud: CloudFacts;
  /** Wave 12, S5: the per-turn coaching once it is known; absent or null while it is being written. */
  coaching?: Coaching | null;
}

export function checklistRows(checklist: Checklist): ChecklistRow[] {
  return CHECK_ITEMS.map((item) => ({ item, label: CHECK_LABELS[item], state: checklist[item] ?? null }));
}

export function howToSayEntries(tips: CoachTip[]): HowToSayEntry[] {
  return tips
    .filter((tip) => tip.kind === 'howto')
    .map((tip) => ({ zh: tip.zh ?? tip.said ?? '', en: tip.better, alts: [...tip.alts], atSec: tip.t }));
}

function phrasingTips(tips: CoachTip[]): (CoachTip & { said: string })[] {
  return tips.filter((tip): tip is CoachTip & { said: string } => tip.kind === 'tip' && tip.said !== null);
}

/** Exactly what `finalReport` sends. */
export function buildReportInput(facts: ReportFacts): ReportInput {
  const transcript: ReportInput['transcript'] = [];
  for (const line of facts.lines) {
    // System notes are not conversation, and help requests stay on this device.
    if (line.who === 'system' || facts.privateLineIds.has(line.id)) continue;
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

function list(parts: string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join('; ')}; and ${parts[parts.length - 1]}`;
}

function cloudCalls(meter: MeterSnapshot, task: 'interviewerAct' | 'howToSay'): number {
  return meter.byTask[task]?.cloud ?? 0;
}

/** A plain, checkable sentence about what went to the cloud. Built only from recorded facts. */
export function buildCloudNote(facts: Pick<ReportFacts, 'cloud' | 'meter' | 'problem'>): string {
  const { cloud } = facts;
  const sent: string[] = [];
  const turns = cloudCalls(facts.meter, 'interviewerAct');
  if (turns > 0) {
    sent.push(`${turns === 1 ? 'one interviewer call' : `${turns} interviewer calls`} (what you said, your code and the test results)`);
  }
  const reviewed = [...new Set(cloud.reviewedVersions)].sort((a, b) => a - b);
  if (reviewed.length === 1) {
    sent.push(`one complexity check of v${reviewed[0]} (your code and the problem)`);
  } else if (reviewed.length > 1) {
    sent.push(`${reviewed.length} complexity checks (${reviewed.map((v) => `v${v}`).join(', ')}: your code and the problem)`);
  }
  const lost = [...new Set(cloud.unansweredReviews)].filter((v) => !reviewed.includes(v)).sort((a, b) => a - b);
  if (lost.length > 0) {
    sent.push(`${lost.length === 1 ? 'a complexity check' : `${lost.length} complexity checks`} of `
      + `${lost.map((v) => `v${v}`).join(', ')} that got no answer and may not have arrived (your code and the problem)`);
  }
  const reportData = '(transcript, code versions, checklist and phrasing tips)';
  if (cloud.report === 'sent') sent.push(`the report request ${reportData}`);
  else if (cloud.report === 'unanswered') {
    sent.push(`a report request, which got no answer and may not have arrived ${reportData}`);
  }
  const coachingData = '(the text of your turns, to write the per-turn English coaching)';
  if (cloud.coaching === 'sent') sent.push(`the coaching request with the report ${coachingData}`);
  else if (cloud.coaching === 'unanswered') {
    sent.push(`a coaching request with the report, which got no answer and may not have arrived ${coachingData}`);
  }
  const helpCalls = cloudCalls(facts.meter, 'howToSay');
  if (helpCalls > 0) {
    sent.push(`${helpCalls === 1 ? 'one English help request' : `${helpCalls} English help requests`} `
      + '(the text you asked about or said in Chinese, and the problem title)');
  }
  // The voice reads the interviewer's lines, not anything the candidate said: it is not a model
  // call about the candidate, so it is listed apart from the calls above.
  if (cloud.cloudVoiceLines > 0 || facts.meter.voice > 0) {
    sent.push("the text of the interviewer's lines, to be read aloud by a cloud voice");
  }

  const sentences: string[] = [
    ...(sent.length > 0 ? [`Sent to the cloud: ${list(sent)}.`] : []),
    facts.problem.source === 'bank'
      ? 'The hidden notes came with the problem bank.'
      : 'The hidden notes for this problem were written by a cloud model when you added it.',
    'Your code ran in this browser.',
  ];
  return sentences.join(' ');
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
    cloudNote: buildCloudNote(facts),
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
