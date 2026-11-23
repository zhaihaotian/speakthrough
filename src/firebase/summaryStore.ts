// Session summaries in Firestore: users/{uid}/sessions/{sessionId}. Scores and metadata only.
// Nothing here rejects: syncing history is a convenience, and the full record is already safe
// in the on-device archive by the time these run.

import type { SessionSummary } from '@/contracts';
import { describeError } from './listeners';
import type { Log } from './listeners';
import type { StoredDoc, StorePort } from './port';
import { isDocId, summaryFromDoc, summaryToDoc } from './summary';
import { withTimeout } from './timeout';
import type { Timers } from './timeout';

/** History shows recent practice; a few hundred rows is far more than anyone scrolls. */
export const MAX_SUMMARIES = 200;
/** A server read slower than this falls back to what is cached on this device. */
export const LIST_TIMEOUT_MS = 6_000;

export interface SummaryStore {
  save(summary: SessionSummary): Promise<void>;
  list(): Promise<SessionSummary[]>;
  /** Removes the signed-in user's summary with this id. Never rejects. */
  remove(id: string): Promise<void>;
}

export interface SummaryStoreDeps extends Timers {
  /** null until the backend has been initialised. */
  store(): StorePort | null;
  user(): { uid: string; anonymous: boolean } | null;
  online(): boolean;
  log: Log;
}

export function createSummaryStore(deps: SummaryStoreDeps): SummaryStore {
  let profileWritten = '';

  /**
   * Starts a write without waiting for it. With the persistent cache a write is queued on this
   * device at once, but its promise settles only when the server confirms it, which offline can
   * be hours away; awaiting it would hang whoever is saving the session.
   */
  function send(what: string, write: () => Promise<void>): void {
    try {
      write().catch((err: unknown) => {
        deps.log.warn(`[firebase] ${what} was not synced (${describeError(err)})`);
      });
    } catch (err) {
      deps.log.warn(`[firebase] ${what} was not synced (${describeError(err)})`);
    }
  }

  async function fromCache(store: StorePort, uid: string): Promise<StoredDoc[]> {
    try {
      return await store.listSummaries(uid, MAX_SUMMARIES, 'cache');
    } catch {
      return [];
    }
  }

  async function rows(store: StorePort, uid: string): Promise<StoredDoc[]> {
    // Offline, a server read only waits for a connection that is not there.
    if (!deps.online()) return fromCache(store, uid);
    try {
      return await withTimeout(deps, store.listSummaries(uid, MAX_SUMMARIES, 'default'), LIST_TIMEOUT_MS);
    } catch (err) {
      deps.log.warn(`[firebase] could not load synced history from the server; using this device's copy (${describeError(err)})`);
      return fromCache(store, uid);
    }
  }

  return {
    async save(summary: SessionSummary): Promise<void> {
      try {
        const store = deps.store();
        const user = deps.user();
        if (!store || !user) return;

        const checked = summaryToDoc(summary);
        if (!checked.ok) {
          // The security rules would refuse it too; say which fields rather than fail silently.
          deps.log.warn(`[firebase] session summary not synced: invalid ${checked.problems.join(', ')}`);
          return;
        }

        const profileKey = `${user.uid}:${user.anonymous}`;
        if (profileWritten !== profileKey) {
          profileWritten = profileKey;
          send('the user profile', () => store.setProfile(user.uid, { anonymous: user.anonymous }));
        }
        const { id } = checked.summary;
        send('a session summary', () => store.setSummary(user.uid, id, { ...checked.summary }));
      } catch (err) {
        deps.log.warn(`[firebase] session summary not synced (${describeError(err)})`);
      }
    },

    async list(): Promise<SessionSummary[]> {
      try {
        const store = deps.store();
        const user = deps.user();
        if (!store || !user) return [];
        const found = await rows(store, user.uid);
        return found
          .map((row) => summaryFromDoc(row.id, row.data))
          .filter((summary): summary is SessionSummary => summary !== null)
          .sort((a, b) => b.startedAt - a.startedAt);
      } catch (err) {
        deps.log.warn(`[firebase] could not load synced history (${describeError(err)})`);
        return [];
      }
    },

    async remove(id: string): Promise<void> {
      try {
        const store = deps.store();
        const user = deps.user();
        if (!store || !user) return;
        // Nothing was ever synced under a name like this (save refuses it), and the SDK would
        // read an id with a slash in it as a path to some other document.
        if (!isDocId(id)) return;
        // Not awaited, for the same reason as a save: offline, the delete is queued on this
        // device (History stops listing the summary at once) and confirmed whenever it can be.
        send('a deleted session summary', () => store.deleteSummary(user.uid, id));
      } catch (err) {
        deps.log.warn(`[firebase] a deleted session summary was not synced (${describeError(err)})`);
      }
    },
  };
}
