// PRIV-m4: the `?fake=1` demo never syncs a summary to the backend; a real interview does.

import { describe, expect, it } from 'vitest';
import type { Report, SessionRecord, SessionSummary } from '@/contracts';
import { createPersist } from './persist';

const record = { report: { id: 'r1' } as Report } as SessionRecord;

function setup(demo: boolean, ready = true) {
  const local: SessionRecord[] = [];
  const synced: SessionSummary[] = [];
  const persist = createPersist({
    saveLocal: async (r) => { local.push(r); },
    saveSummary: async (s) => { synced.push(s); },
    summarize: (r) => ({ id: r.id }) as SessionSummary,
    backendReady: () => ready,
    demo,
  });
  return { persist, local, synced };
}

describe('createPersist', () => {
  it('PRIV-m4: a demo session is saved on this device only', async () => {
    const { persist, local, synced } = setup(true);
    await persist(record);
    expect(local).toHaveLength(1);
    expect(synced).toEqual([]);
  });

  it('a real session with a report syncs its summary when the backend is ready', async () => {
    const { persist, local, synced } = setup(false);
    await persist(record);
    expect(local).toHaveLength(1);
    expect(synced).toEqual([{ id: 'r1' }]);
    const offline = setup(false, false);
    await offline.persist(record);
    expect(offline.synced).toEqual([]);
  });
});
