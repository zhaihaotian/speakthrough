// The session's memory: facts collected for the report and the record (split out of core.ts).

import type { AiResult, Checklist, CoachTip, CodeReview, InterviewerMove, JudgeResult, SolutionVersion } from '@/contracts';

/** Facts the session collects for the report and the record; nothing here is rendered directly. */
export interface SessionMemory {
  /** Epoch ms of the Start click; 0 until then. */
  startedAt: number;
  /** Injected-clock ms of the Start click; null until then. */
  startMs: number | null;
  /** Interview length, frozen when the report flow begins. */
  endSec: number | null;
  versions: SolutionVersion[];
  /** Every coach tip, shown live or held back by the throttle. */
  tips: CoachTip[];
  moves: { t: number; move: InterviewerMove }[];
  selfAssessment: string | null;
  /** Candidate lines that were requests for English help: kept out of AI context and uploads. */
  privateLineIds: Set<string>;
  checklist: Checklist;
  lastJudge: JudgeResult | null;
  /**
   * The code of the last judge the policy has been told about ('judged' dispatched). The model's
   * facts compare against it, so a judge held behind a turn does not reach that turn's facts.
   */
  judgedCodeSeen: string | null;
  /** Cloud review per version; null = asked for but failed. */
  reviews: Map<number, AiResult<CodeReview> | null>;
  /** Versions whose code and problem the cloud review answered for: they were certainly sent. */
  reviewedVersions: number[];
  /** Versions whose review was attempted but got no answer: they may or may not have arrived. */
  unansweredReviews: number[];
  /** The report request: not made, answered by the cloud, or attempted without an answer. */
  reportUpload: 'none' | 'sent' | 'unanswered';
  cloudVoiceLines: number;
}

export function emptyMemory(): SessionMemory {
  return {
    startedAt: 0,
    startMs: null,
    endSec: null,
    versions: [],
    tips: [],
    moves: [],
    selfAssessment: null,
    privateLineIds: new Set(),
    checklist: { hintsUsed: 0, stuckSec: 0 },
    lastJudge: null,
    judgedCodeSeen: null,
    reviews: new Map(),
    reviewedVersions: [],
    unansweredReviews: [],
    reportUpload: 'none',
    cloudVoiceLines: 0,
  };
}
