// Report contract (SPEC 4.8). The cloud writes scores and English coaching; everything factual
// (checklist, versions, test results, meter) is filled in locally from the session record.

import type { CheckItem, CheckState, InterviewerStyle } from './interview';
import type { MeterSnapshot } from './telemetry';

export type Dimension = 'clarify' | 'solve' | 'code' | 'verify' | 'communicate';

export const DIMENSIONS: readonly Dimension[] = ['clarify', 'solve', 'code', 'verify', 'communicate'];

export const DIMENSION_LABELS: Record<Dimension, string> = {
  clarify: 'Clarify', solve: 'Solve', code: 'Code', verify: 'Verify', communicate: 'Communicate',
};

export interface DimensionScore {
  dimension: Dimension;
  /** 1–4; 2 is the pass mark. */
  score: 1 | 2 | 3 | 4;
  /** One sentence of evidence. */
  evidence: string;
  /** Second of the interview the evidence points at, or null. */
  atSec: number | null;
}

export interface SayItBetter {
  said: string;
  better: string;
  /** Optional short reason: 'more natural', 'article', 'tense'. Never about accent. */
  why: string | null;
}

/**
 * Wave 12: coaching for one candidate turn (the `coachTurns` task). `meant` is what they were trying
 * to say, as one plain sentence; `better` is a natural way to say it out loud at their level (not a
 * perfect essay sentence); `why` is a short reason ('article', 'word order', 'more direct') or null.
 */
export interface TurnCoaching {
  /** The transcript line's id. */
  id: string;
  meant: string;
  better: string;
  why: string | null;
}

/** A coached turn as the report shows it: with the words as said and the time. */
export interface CoachedTurn extends TurnCoaching {
  said: string;
  atSec: number;
}

/** One "I'm done" snapshot. */
export interface SolutionVersion {
  version: number;
  atSec: number;
  code: string;
  passed: number;
  total: number;
  tooSlow: boolean;
  /** Label of the first failing test, if any: '"abba": expected 2, got 3'. */
  firstFail: string | null;
  /** Filled from the cloud review or the matched approach: 'Sliding window · O(n) time, O(k) space'. */
  label: string | null;
}

export interface HowToSayEntry {
  /** The Chinese as the speech engine heard it (or as typed). */
  zh: string;
  en: string;
  alts: string[];
  atSec: number;
}

/** The part of the report the cloud model writes. */
export interface ReportAi {
  scores: DimensionScore[];
  /** One or two sentences overall. */
  summary: string;
  /** Up to 5 most useful rewrites. */
  sayItBetter: SayItBetter[];
  /** 4–7 sentences: how a fluent speaker would explain this solution out loud. */
  nativeWalkthrough: string;
  /** One concrete thing to do next time. */
  nextTime: string;
}

export interface ChecklistRow {
  item: CheckItem;
  label: string;
  state: CheckState | null;
}

export interface Report extends ReportAi {
  id: string;
  problemId: string;
  problemTitle: string;
  /** Epoch ms. */
  startedAt: number;
  durationSec: number;
  style: InterviewerStyle;
  /** Always 'cloud' since wave 13; 'local' only in reports saved by earlier versions (their offline short report). */
  source: 'cloud' | 'local';
  checklist: ChecklistRow[];
  hintsUsed: number;
  solutions: SolutionVersion[];
  /** Follow-ups that were discussed: the question text. */
  followUps: string[];
  howToSay: HowToSayEntry[];
  /**
   * Wave 12: every substantive turn with what it meant and a better way to say it, in the order
   * said. Absent in reports saved before wave 12 and while it is still being written; [] when the
   * model found nothing to improve. `coachingSource` says who wrote it: 'cloud' since wave 13
   * ('on_device' only in reports saved by earlier versions).
   */
  turnCoaching?: CoachedTurn[];
  coachingSource?: 'cloud' | 'on_device' | null;
  hybrid: MeterSnapshot;
  /** Plain sentence listing exactly what went to the cloud. */
  cloudNote: string;
  selfAssessment: string | null;
}

/** What Firestore stores per session (scores and metadata only; no transcript, no code). */
export interface SessionSummary {
  id: string;
  problemId: string;
  problemTitle: string;
  startedAt: number;
  durationSec: number;
  scores: Record<Dimension, number>;
  hintsUsed: number;
  /** `cloud` is cloud text inference; cloud voice lines are not counted here. */
  hybrid: { onDevice: number; cloud: number; avgOnDeviceMs: number | null };
  source: 'cloud' | 'local';
}
