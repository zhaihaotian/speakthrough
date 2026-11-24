// Saving a finished session: always on this device; a score summary to the user's backend history
// only for a real interview. The `?fake=1` demo keeps everything on this device (PRIV-m4): its
// scripted sessions must not fill the real history, and the demo says it sends nothing.

import type { Report, SessionRecord, SessionSummary } from '@/contracts';

export interface PersistDeps {
  saveLocal(record: SessionRecord): Promise<void>;
  saveSummary(summary: SessionSummary): Promise<void>;
  summarize(report: Report): SessionSummary;
  /** Firebase is initialised. Read at save time: it may come up after the session started. */
  backendReady(): boolean;
  /** The rule-only demo (`?fake=1`). */
  demo: boolean;
}

export function createPersist(deps: PersistDeps): (record: SessionRecord) => Promise<void> {
  return async (record) => {
    try {
      await deps.saveLocal(record);
    } catch (err) {
      console.error('[services] could not save the session on this device', err);
    }
    if (record.report && !deps.demo && deps.backendReady()) await deps.saveSummary(deps.summarize(record.report));
  };
}
