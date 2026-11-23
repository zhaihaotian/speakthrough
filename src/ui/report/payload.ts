// What the consent dialog says about the upload, derived from the payload itself so the
// summary can never drift from what is actually sent.

import { CHECK_ITEMS, CHECK_LABELS } from '@/contracts';
import type { CheckItem, CheckState, ReportInput } from '@/contracts';

export interface PayloadSummary {
  transcriptLines: number;
  yours: number;
  interviewers: number;
  versions: number;
  codeLines: number;
  tips: number;
  hintsUsed: number;
  hasSelfAssessment: boolean;
  checklist: { item: CheckItem; label: string; state: CheckState | null }[];
  /** The exact object, pretty-printed for reading. */
  json: string;
  /** Size of the compact JSON in UTF-8 bytes: an honest "about this much text". */
  bytes: number;
}

export function summarisePayload(payload: ReportInput): PayloadSummary {
  const yours = payload.transcript.filter((line) => line.who === 'you').length;
  const sent = new Map(payload.checklist.map((row) => [row.item, row.state]));
  return {
    transcriptLines: payload.transcript.length,
    yours,
    interviewers: payload.transcript.length - yours,
    versions: payload.solutions.length,
    codeLines: payload.solutions.reduce((sum, v) => sum + v.code.replace(/\s+$/, '').split('\n').length, 0),
    tips: payload.tips.length,
    hintsUsed: payload.hintsUsed,
    hasSelfAssessment: Boolean(payload.selfAssessment?.trim()),
    // Only what the payload carries: an item it does not list is not shown as "sent".
    checklist: CHECK_ITEMS.filter((item) => sent.has(item)).map((item) => ({
      item, label: CHECK_LABELS[item], state: sent.get(item) ?? null,
    })),
    json: JSON.stringify(payload, null, 2),
    bytes: new TextEncoder().encode(JSON.stringify(payload)).length,
  };
}

/** 840 → "840 bytes"; 12600 → "12.3 KB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
