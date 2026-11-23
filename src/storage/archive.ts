// The on-device archive: full session records (transcript, code, report) and the user's own
// problems, in IndexedDB. Nothing in this file talks to the network.
//
// Failure policy: reads never reject (a broken store shows up as "nothing saved" rather than a
// crashed screen); writes reject, so the caller can tell the user their data was not kept.

import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase } from 'idb';
import type { LocalArchive, Problem, SessionRecord } from '@/contracts';
import { upgradeRecord } from './upgrade';

export const DB_NAME = 'speakthrough';
export const DB_VERSION = 1;
/**
 * Opening takes milliseconds. A browser profile in a bad state can leave the request unanswered
 * for good; after this long the call fails like any other storage error instead of hanging the
 * screen (or the end of an interview) that is waiting for it.
 */
export const OPEN_TIMEOUT_MS = 10_000;

/** Problems are wrapped so "Your problems" can list the most recently saved first. */
interface StoredProblem {
  id: string;
  savedAt: number;
  problem: Problem;
}

interface ArchiveSchema extends DBSchema {
  sessions: { key: string; value: SessionRecord; indexes: { startedAt: number } };
  problems: { key: string; value: StoredProblem };
}

type ArchiveDb = IDBPDatabase<ArchiveSchema>;

export interface ArchiveOptions {
  /** Database name; tests use their own. */
  name?: string;
  /** Epoch ms clock, for the saved-at stamp on problems. */
  now?: () => number;
  /** Timer for the open time limit; tests pass their own so they never sleep. */
  setTimeout?: (cb: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

function isDataCloneError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'DataCloneError';
}

function requireId(kind: string, id: unknown): asserts id is string {
  if (typeof id !== 'string' || id === '') throw new TypeError(`Cannot store a ${kind} without an id`);
}

export function createLocalArchiveWith(options: ArchiveOptions = {}): LocalArchive {
  const name = options.name ?? DB_NAME;
  const now = options.now ?? Date.now;
  const setTimer = options.setTimeout ?? ((cb: () => void, ms: number): unknown => globalThis.setTimeout(cb, ms));
  const clearTimer = options.clearTimeout
    ?? ((handle: unknown): void => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));
  let opening: Promise<ArchiveDb> | null = null;
  let warned = false;

  function open(): Promise<ArchiveDb> {
    if (opening) return opening;
    let attempt: Promise<ArchiveDb>;
    let connection: Promise<ArchiveDb>;
    const forget = () => { if (opening === attempt) opening = null; };
    /** Closes the connection whenever it exists, now or later; nobody will use it again. */
    const letGo = () => { void connection.then((db) => db.close(), () => {}); };
    try {
      connection = openDB<ArchiveSchema>(name, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('sessions')) {
            db.createObjectStore('sessions', { keyPath: 'id' }).createIndex('startedAt', 'startedAt');
          }
          if (!db.objectStoreNames.contains('problems')) db.createObjectStore('problems', { keyPath: 'id' });
        },
        blocking() {
          // A newer build in another tab wants to upgrade (or the site data is being cleared):
          // let go so it is not stuck behind this tab.
          forget();
          letGo();
        },
        terminated: forget,
      });
    } catch (err) {
      // No IndexedDB at all (the global is missing): same as a failed open.
      return Promise.reject(err);
    }
    attempt = new Promise<ArchiveDb>((resolve, reject) => {
      const timer = setTimer(() => {
        // The next call starts over. Should this connection still arrive, it is closed at once,
        // so it cannot sit in the way of an upgrade or of clearing the site data.
        forget();
        letGo();
        reject(new Error('The browser\'s storage did not answer'));
      }, OPEN_TIMEOUT_MS);
      connection.then(
        (db) => { clearTimer(timer); resolve(db); },
        (err: unknown) => { clearTimer(timer); reject(err); },
      );
    });
    opening = attempt;
    // A failed open is not cached: the next call tries again.
    attempt.catch(forget);
    return attempt;
  }

  /** Reads fall back to `empty` when the store cannot be opened or read. */
  async function read<T>(empty: T, job: (db: ArchiveDb) => Promise<T>): Promise<T> {
    try {
      return await job(await open());
    } catch (err) {
      if (!warned) {
        warned = true;
        console.warn('[archive] could not read saved data on this device', err);
      }
      return empty;
    }
  }

  async function put<S extends 'sessions' | 'problems'>(
    store: S, value: ArchiveSchema[S]['value'],
  ): Promise<void> {
    const db = await open();
    try {
      await db.put(store, value);
    } catch (err) {
      if (!isDataCloneError(err)) throw err;
      // Something non-serialisable slipped into the record. Losing that one value is better than
      // losing the whole session, so store the JSON-safe copy.
      await db.put(store, JSON.parse(JSON.stringify(value)) as ArchiveSchema[S]['value']);
    }
  }

  return {
    async saveSession(record: SessionRecord): Promise<void> {
      requireId('session', record.id);
      // The list is read through the startedAt index; a record without a valid key would be
      // stored but never listed.
      if (!Number.isFinite(record.startedAt)) throw new TypeError('Cannot store a session without a start time');
      await put('sessions', record);
    },

    // Both reads hand records out in the current shape, whichever build saved them.
    getSession: (id: string) => read<SessionRecord | undefined>(undefined, async (db) => {
      const record = await db.get('sessions', id);
      return record === undefined ? undefined : upgradeRecord(record);
    }),

    listSessions: () => read<SessionRecord[]>([], async (db) => {
      const oldestFirst = await db.getAllFromIndex('sessions', 'startedAt');
      return oldestFirst.reverse().map(upgradeRecord);
    }),

    async deleteSession(id: string): Promise<void> {
      await (await open()).delete('sessions', id);
    },

    async saveProblem(problem: Problem): Promise<void> {
      requireId('problem', problem.id);
      await put('problems', { id: problem.id, savedAt: now(), problem });
    },

    listProblems: () => read<Problem[]>([], async (db) => {
      const stored = await db.getAll('problems');
      return stored
        .filter((entry) => typeof entry?.problem?.id === 'string')
        .sort((a, b) => (b.savedAt - a.savedAt) || a.id.localeCompare(b.id))
        .map((entry) => entry.problem);
    }),

    async deleteProblem(id: string): Promise<void> {
      await (await open()).delete('problems', id);
    },
  };
}
