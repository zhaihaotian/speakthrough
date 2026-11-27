// Saving a finished session: always on this device, and a score summary to the user's backend
// history once the report is there.

import type { Report, SessionRecord, SessionSummary } from '@/contracts';

export interface PersistDeps {
  saveLocal(record: SessionRecord): Promise<void>;
  saveSummary(summary: SessionSummary): Promise<void>;
  summarize(report: Report): SessionSummary;
  /** Firebase is initialised. Read at save time: it may come up after the session started. */
  backendReady(): boolean;
}

export function createPersist(deps: PersistDeps): (record: SessionRecord) => Promise<void> {
  return async (record) => {
    try {
      await deps.saveLocal(record);
    } catch (err) {
      console.error('[services] could not save the session on this device', err);
    }
    if (record.report && deps.backendReady()) await deps.saveSummary(deps.summarize(record.report));
  };
}
