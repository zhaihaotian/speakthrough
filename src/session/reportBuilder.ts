// Pure report assembly: the exact upload payload, the on-device short report, and the merge of
// the cloud model's part (scores, coaching) with the facts only this device knows.

import { CHECK_ITEMS, CHECK_LABELS, DIMENSIONS, ON_DEVICE_TASKS, SPOKEN_TEXT_TASKS } from '@/contracts';
import type {
  Checklist, ChecklistRow, CoachTip, DimensionScore, HowToSayEntry, InterviewerStyle, MeterSnapshot,
  Problem, Report, ReportAi, ReportInput, SayItBetter, SolutionVersion, TranscriptLine,
} from '@/contracts';
import type { Coaching } from './coaching';
import { nextTimeFor, scoreLocally, testedVersions } from './localScores';

/** Most rewrites a report lists (SPEC 4.8: the top five). */
const MAX_SAY_IT_BETTER = 5;

/** What really left this device during the session. Every field is recorded, none is assumed. */
export interface CloudFacts {
  /** Versions the cloud complexity check answered for (code and problem certainly left the device). */
  reviewedVersions: number[];
  /** Versions whose check was attempted without an answer (may or may not have left the device). */
  unansweredReviews: number[];
  /** The approved report request: not made, answered, or attempted without an answer. */
  report: 'none' | 'sent' | 'unanswered';
  /**
   * 'device' / 'browser-cloud' as the recogniser reported; 'mixed' when it was restarted and both
   * happened; 'none' when it never listened.
   */
  speech: 'device' | 'browser-cloud' | 'mixed' | 'none';
  /** Interviewer lines the Speaker reported as read aloud by the cloud voice. */
  cloudVoiceLines: number;
  /**
   * Wave 12, S5: the coaching request sent with the approved report: not made (or kept on this
   * device), answered by the cloud, or attempted without an answer. Absent = 'none'.
   */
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

/** Exactly what `finalReport` uploads, and exactly what the confirm dialog shows. */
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

/**
 * Calls of on-device tasks that the cloud answered (cloud mode), from the meter's own records.
 * The Chinese help (SPOKEN_TEXT_TASKS) may use the cloud on any machine: counted apart.
 */
export function cloudModeCalls(meter: MeterSnapshot): number {
  let n = 0;
  for (const task of ON_DEVICE_TASKS) if (!SPOKEN_TEXT_TASKS.includes(task)) n += meter.byTask[task]?.cloud ?? 0;
  return n;
}

/** Wave 12: English / Chinese help requests the cloud answered (howToSay is cloud-first on any machine). */
export function chineseHelpCloudCalls(meter: MeterSnapshot): number {
  let n = 0;
  for (const task of SPOKEN_TEXT_TASKS) n += meter.byTask[task]?.cloud ?? 0;
  return n;
}

/** A plain, checkable sentence about what went to the cloud. Built only from recorded facts. */
export function buildCloudNote(facts: Pick<ReportFacts, 'cloud' | 'meter' | 'problem'>): string {
  const { cloud } = facts;
  const sent: string[] = [];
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
  if (cloud.report === 'sent') sent.push(`the report request you approved ${reportData}`);
  else if (cloud.report === 'unanswered') {
    sent.push(`a report request you approved, which got no answer and may not have arrived ${reportData}`);
  }
  const coachingData = '(the text of your turns, to write the per-turn English coaching)';
  if (cloud.coaching === 'sent') sent.push(`the coaching request you approved with the report ${coachingData}`);
  else if (cloud.coaching === 'unanswered') {
    sent.push(`a coaching request you approved with the report, which got no answer and may not have arrived ${coachingData}`);
  }
  const helpCalls = chineseHelpCloudCalls(facts.meter);
  if (helpCalls > 0) {
    sent.push(`${helpCalls === 1 ? 'one English help request' : `${helpCalls} English help requests`} `
      + '(the text you asked about or said in Chinese, and the problem title)');
  }
  const modeCalls = cloudModeCalls(facts.meter);
  if (modeCalls > 0) {
    sent.push(`${modeCalls} interviewer and coaching ${modeCalls === 1 ? 'call' : 'calls'} with what you said, typed `
      + 'or wrote, because this computer had no ready on-device model (cloud mode)');
  }
  // The voice reads the interviewer's lines, not anything the candidate said: it is not a model
  // call about the candidate, so it is listed apart from the calls above.
  if (cloud.cloudVoiceLines > 0 || facts.meter.voice > 0) {
    sent.push("the text of the interviewer's lines, to be read aloud by a cloud voice");
  }

  const sentences: string[] = [
    sent.length > 0
      ? `Sent to the cloud: ${list(sent)}.`
      : 'Nothing you said, typed or wrote was sent to a cloud model in this session.',
    facts.problem.source === 'bank'
      ? 'The hidden notes came with the problem bank.'
      : 'The hidden notes for this problem were written by a cloud model when you added it.',
    'Your code ran in this browser.',
  ];
  if (cloud.speech === 'device') {
    sentences.push('Your voice was transcribed on this computer and the audio was never uploaded.');
  } else if (cloud.speech === 'browser-cloud') {
    sentences.push("Your voice was transcribed by your browser's online speech service, because on-device speech "
      + 'recognition is not available here.');
  } else if (cloud.speech === 'mixed') {
    sentences.push("Your voice was transcribed on this computer for part of the session and by your browser's online "
      + 'speech service for the rest.');
  }
  return sentences.join(' ');
}

function sayItBetterFromTips(tips: CoachTip[]): SayItBetter[] {
  const seen = new Set<string>();
  const out: SayItBetter[] = [];
  for (const tip of phrasingTips(tips)) {
    const key = tip.said.toLowerCase();
    // The silence card is a prompt, not a rewrite of something the candidate said.
    if (seen.has(key) || tip.said.startsWith('(')) continue;
    seen.add(key);
    out.push({ said: tip.said, better: tip.better, why: tip.why });
    if (out.length === MAX_SAY_IT_BETTER) break;
  }
  return out;
}

function localSummary(facts: ReportFacts): string {
  const rows = checklistRows(facts.checklist).filter((row) => row.state !== null);
  const own = rows.filter((row) => row.state?.by === 'candidate').length;
  // A version the runner could not test says nothing; the summary is about the last one it did.
  const tested = testedVersions(facts.versions);
  const last = tested[tested.length - 1];
  const first = rows.length === 0
    ? `None of the ${CHECK_ITEMS.length} checklist items were covered.`
    : `You covered ${rows.length} of ${CHECK_ITEMS.length} checklist items, ${own} of them without being asked.`;
  let second = facts.versions.length > 0
    ? 'The hidden tests could not run in this browser, so no version was tested.'
    : 'No finished version was tested.';
  if (last) {
    const newest = facts.versions[facts.versions.length - 1] === last;
    const later = newest ? '' : ' A later version could not be tested in this browser.';
    second = last.passed === last.total
      ? `${newest ? 'Your final version' : `v${last.version}`} passed all ${last.total} hidden tests`
        + `${last.tooSlow ? ', but was too slow on the large input' : ''}.${later}`
      : `${newest ? 'Your last version' : `v${last.version}`} passed ${last.passed} of ${last.total} hidden tests.${later}`;
  }
  return `${first} ${second}`;
}

function localFacts(facts: ReportFacts): Omit<Report, keyof ReportAi | 'source'> {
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

/** The short report made by fixed rules on this device (offline, or when the upload is declined). */
export function buildLocalReport(facts: ReportFacts): Report {
  const scores = scoreLocally(facts);
  return {
    ...localFacts(facts),
    source: 'local',
    scores,
    summary: localSummary(facts),
    sayItBetter: sayItBetterFromTips(facts.tips),
    // Only the cloud model writes this; the report screen hides the section when it is empty.
    nativeWalkthrough: '',
    nextTime: nextTimeFor(scores),
  };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function cleanScore(raw: DimensionScore | undefined, fallback: DimensionScore, durationSec: number): DimensionScore {
  if (!raw || !Number.isFinite(raw.score)) return fallback;
  const rounded = Math.min(4, Math.max(1, Math.round(raw.score)));
  const score: DimensionScore['score'] = rounded === 1 ? 1 : rounded === 2 ? 2 : rounded === 3 ? 3 : 4;
  const at = typeof raw.atSec === 'number' && Number.isFinite(raw.atSec)
    ? Math.min(Math.max(0, Math.round(raw.atSec)), durationSec)
    : null;
  return { dimension: fallback.dimension, score, evidence: text(raw.evidence) || fallback.evidence, atSec: at };
}

/**
 * The full report: the cloud model's scores and coaching, with every factual field filled in
 * from this device. Anything the model left out or got out of range falls back to the local rules.
 */
export function mergeCloudReport(ai: ReportAi, facts: ReportFacts): Report {
  const local = buildLocalReport(facts);
  const given = Array.isArray(ai.scores) ? ai.scores : [];
  const scores = DIMENSIONS.map((dimension, i) => {
    const fallback = local.scores[i] ?? { dimension, score: 2 as const, evidence: '', atSec: null };
    return cleanScore(given.find((s) => s?.dimension === dimension), fallback, facts.durationSec);
  });
  const rewrites = (Array.isArray(ai.sayItBetter) ? ai.sayItBetter : [])
    .filter((r) => text(r?.said) !== '' && text(r?.better) !== '')
    .slice(0, MAX_SAY_IT_BETTER)
    .map((r) => ({ said: text(r.said), better: text(r.better), why: text(r.why) || null }));
  return {
    ...localFacts(facts),
    source: 'cloud',
    scores,
    summary: text(ai.summary) || local.summary,
    sayItBetter: rewrites.length > 0 ? rewrites : local.sayItBetter,
    nativeWalkthrough: text(ai.nativeWalkthrough),
    nextTime: text(ai.nextTime) || local.nextTime,
  };
}
