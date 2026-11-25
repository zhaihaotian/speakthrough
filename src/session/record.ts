// The SessionRecord: everything a finished session leaves behind on this device.

import type { InterviewMode, InterviewerMove, Report, ReportInput, SessionRecord } from '@/contracts';
import type { ReportFacts } from './reportBuilder';

export function buildRecord(args: {
  facts: ReportFacts;
  moves: { t: number; move: InterviewerMove }[];
  reportInput: ReportInput | null;
  report: Report | null;
  /** v0.3: SessionDeps.interviewMode ('hybrid'); left out for the iteration-1 path. */
  interviewMode?: InterviewMode | null;
}): SessionRecord {
  const { facts, moves, reportInput, report } = args;
  return {
    id: facts.id,
    problemId: facts.problem.id,
    problemTitle: facts.problem.title,
    startedAt: facts.startedAt,
    durationSec: facts.durationSec,
    style: facts.style,
    // Copies: the record must not change if the session object lives on after it was saved.
    lines: facts.lines.map((line) => ({ ...line })),
    tips: facts.tips.map((tip) => ({ ...tip, alts: [...tip.alts] })),
    versions: facts.versions.map((v) => ({ ...v })),
    checklist: { ...facts.checklist },
    moves: moves.map((m) => ({ ...m })),
    ...(args.interviewMode !== undefined ? { interviewMode: args.interviewMode } : {}),
    reportInput,
    report,
  };
}
