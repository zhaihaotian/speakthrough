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

/**
 * Before the Hybrid meter counted the interviewer's voice on its own (`voice`), every spoken line
 * was part of `cloud` and of `avgCloudMs`. The per-task counts were already kept, so the split
 * can be redone for the counts. A meter that already has `voice` is returned as it is.
 */
export function upgradeMeter(hybrid: MeterSnapshot): MeterSnapshot {
  if (typeof hybrid.voice === 'number') return hybrid;
  const spoken = isObject(hybrid.byTask) && isObject(hybrid.byTask.speak) ? count(hybrid.byTask.speak.cloud) : 0;
  return {
    ...hybrid,
    cloud: Math.max(0, count(hybrid.cloud) - spoken),
    voice: spoken,
    // The stored average mixed voice lines with model calls and cannot be taken apart again:
    // showing nothing is honest, showing the mixed figure as "cloud inference" is not.
    avgCloudMs: spoken > 0 ? null : hybrid.avgCloudMs ?? null,
    avgVoiceMs: null,
  };
}

/** The record in the current shape; the same object when it already is. */
export function upgradeRecord(record: SessionRecord): SessionRecord {
  const report = record.report;
  if (!isObject(report) || !isObject(report.hybrid)) return record;
  const hybrid = upgradeMeter(report.hybrid);
  return hybrid === report.hybrid ? record : { ...record, report: { ...report, hybrid } };
}
