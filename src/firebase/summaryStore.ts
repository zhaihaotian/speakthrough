// Session summaries in Firestore: users/{uid}/sessions/{sessionId}. Scores and metadata only.
// Nothing here rejects: syncing history is a convenience, and the full record is already safe
// in the on-device archive by the time these run.

import type { SessionSummary } from '@/contracts';
import { describeError } from './listeners';
import type { Log } from './listeners';
import type { StoredDoc, StorePort } from './port';
import { summaryFromDoc, summaryToDoc } from './summary';

/** History shows recent practice; a few hundred rows is far more than anyone scrolls. */
export const MAX_SUMMARIES = 200;
/** A server read slower than this falls back to what is cached on this device. */
export const LIST_TIMEOUT_MS = 6_000;

export interface SummaryStore {
  save(summary: SessionSummary): Promise<void>;
  list(): Promise<SessionSummary[]>;
}

export interface SummaryStoreDeps {
  /** null until the backend has been initialised. */
  store(): StorePort | null;
  user(): { uid: string; anonymous: boolean } | null;
  online(): boolean;
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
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

  function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = deps.setTimeout(() => reject(new Error('timed out')), ms);
      work.then(
        (value) => { deps.clearTimeout(timer); resolve(value); },
        (err: unknown) => { deps.clearTimeout(timer); reject(err); },
      );
    });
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
      return await withTimeout(store.listSummaries(uid, MAX_SUMMARIES, 'default'), LIST_TIMEOUT_MS);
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
  };
}
