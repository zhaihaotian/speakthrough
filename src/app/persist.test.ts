import { describe, expect, it } from 'vitest';
import type { Report, SessionRecord, SessionSummary } from '@/contracts';
import { createPersist } from './persist';

const record = { report: { id: 'r1' } as Report } as SessionRecord;

function setup(ready = true) {
  const local: SessionRecord[] = [];
  const synced: SessionSummary[] = [];
  const persist = createPersist({
    saveLocal: async (r) => { local.push(r); },
    saveSummary: async (s) => { synced.push(s); },
    summarize: (r) => ({ id: r.id }) as SessionSummary,
    backendReady: () => ready,
  });
  return { persist, local, synced };
}

describe('createPersist', () => {
  it('a session with a report syncs its summary when the backend is ready', async () => {
    const { persist, local, synced } = setup();
    await persist(record);
    expect(local).toHaveLength(1);
    expect(synced).toEqual([{ id: 'r1' }]);
    const offline = setup(false);
    await offline.persist(record);
    expect(offline.synced).toEqual([]);
  });

  it('a session saved before its report is written is kept on this device only', async () => {
    const { persist, local, synced } = setup();
    await persist({ report: null } as SessionRecord);
    expect(local).toHaveLength(1);
    expect(synced).toEqual([]);
  });
});
