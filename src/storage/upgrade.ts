// Records outlive the build that wrote them. This brings a session saved by an earlier build up
// to the current contracts on the way out of the archive, so History and the Report screen never
// meet a half-old shape. Pure: nothing stored is rewritten.

import type { MeterSnapshot, SessionRecord } from '@/contracts';

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

function field(value: unknown, key: string): unknown {
  return isObject(value) ? (value as Record<string, unknown>)[key] : undefined;
}

/**
 * Older builds also recorded the interviewer's cloud voice (task 'speak'). The first of them
 * counted its lines inside `cloud` and `avgCloudMs`, and had no `voice` field: those lines are
 * taken back out of `cloud` here. A meter with `voice` already kept them apart. The old voice
 * fields themselves (`voice`, `avgVoiceMs`, `byTask.speak`) stay; readers ignore them.
 */
export function upgradeMeter(hybrid: MeterSnapshot): MeterSnapshot {
  if (typeof field(hybrid, 'voice') === 'number') return hybrid;
  const spoken = count(field(field(hybrid.byTask, 'speak'), 'cloud'));
  if (spoken === 0) return hybrid;
  return {
    ...hybrid,
    cloud: Math.max(0, count(hybrid.cloud) - spoken),
    // The stored average mixed voice lines with model calls and cannot be taken apart again.
    avgCloudMs: null,
  };
}

/** The record in the current shape; the same object when it already is. */
export function upgradeRecord(record: SessionRecord): SessionRecord {
  const report = record.report;
  if (!isObject(report) || !isObject(report.hybrid)) return record;
  const hybrid = upgradeMeter(report.hybrid);
  return hybrid === report.hybrid ? record : { ...record, report: { ...report, hybrid } };
}
