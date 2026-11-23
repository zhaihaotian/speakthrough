// The data behind the History screen: this browser's sessions, the synced scores, who is signed
// in, and Delete. The screen only renders what this hook returns.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Backend, BackendUser, SessionRecord, SessionSummary } from '@/contracts';
import { useServices } from '@/app/context';
import { mergeHistory } from './merge';
import type { HistoryEntry } from './merge';

/**
 * Far longer than IndexedDB takes when it works. Past this the screen stops waiting and says the
 * sessions could not be read (a late answer is still shown when it comes).
 */
export const LOCAL_LOAD_MS = 8000;
/**
 * How long Delete waits for the synced copy. A remote delete that is queued while offline only
 * answers once the connection is back, and the dialog must not hang until then.
 */
export const SYNC_WAIT_MS = 4000;

type Local =
  | { status: 'loading' }
  | { status: 'ready'; records: SessionRecord[] }
  | { status: 'error' };

/** What Delete could not finish: nothing was removed, or only the copy in this browser was. */
export type DeleteFailure = 'local' | 'synced';

export interface HistoryData {
  /** This browser's own sessions: still loading, read, or unreadable. */
  localStatus: Local['status'];
  /** False until the synced scores have answered once. */
  syncedLoaded: boolean;
  user: BackendUser | null;
  /** One entry per session, newest first. Empty while this browser's sessions are loading. */
  entries: HistoryEntry[];
  reloadLocal(): void;
  /**
   * Deletes the copy in this browser, then the synced scores. Resolves (never rejects) with what
   * could not be done, or null when the session is gone.
   */
  remove(entry: HistoryEntry): Promise<DeleteFailure | null>;
}

/** Firebase may have failed to start (the app still works on-device): then nobody is signed in. */
function currentUser(backend: Backend): BackendUser | null {
  try {
    return backend.user();
  } catch {
    return null;
  }
}

function waitFor(promise: Promise<unknown>, ms: number): Promise<'done' | 'failed' | 'pending'> {
  return new Promise((resolve) => {
    const id = setTimeout(() => resolve('pending'), ms);
    promise.then(
      () => { clearTimeout(id); resolve('done'); },
      () => { clearTimeout(id); resolve('failed'); },
    );
  });
}

export function useHistory(): HistoryData {
  const { archive, backend } = useServices();
  const [local, setLocal] = useState<Local>({ status: 'loading' });
  const [summaries, setSummaries] = useState<SessionSummary[] | null>(null);
  const [user, setUser] = useState<BackendUser | null>(() => currentUser(backend));
  // Ids deleted on this screen. An answer that was already on its way (a list requested before
  // the delete, a sign-in finishing) must not bring the row back.
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());

  // Late answers from a superseded load, or after leaving the screen, are dropped.
  const alive = useRef(true);
  const localLoad = useRef(0);
  const summaryLoad = useRef(0);
  const localTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reloadLocal = useCallback(() => {
    const load = ++localLoad.current;
    const current = () => alive.current && localLoad.current === load;
    const stopWaiting = () => {
      if (localTimer.current !== null) clearTimeout(localTimer.current);
      localTimer.current = null;
    };
    stopWaiting();
    setLocal({ status: 'loading' });
    localTimer.current = setTimeout(() => {
      localTimer.current = null;
      if (!current()) return;
      console.error('[history] the sessions saved on this device did not load in time');
      setLocal((prev) => (prev.status === 'loading' ? { status: 'error' } : prev));
    }, LOCAL_LOAD_MS);
    Promise.resolve().then(() => archive.listSessions()).then(
      (records) => {
        if (!current()) return;
        stopWaiting();
        setLocal({ status: 'ready', records });
      },
      (err: unknown) => {
        console.error('[history] could not read the sessions saved on this device', err);
        if (!current()) return;
        stopWaiting();
        setLocal({ status: 'error' });
      },
    );
  }, [archive]);

  const loadSummaries = useCallback(() => {
    const load = ++summaryLoad.current;
    const current = () => alive.current && summaryLoad.current === load;
    Promise.resolve().then(() => backend.listSummaries()).then(
      (list) => { if (current()) setSummaries(list); },
      (err: unknown) => {
        // The contract says this never rejects; if it does, the device's own sessions still show.
        console.error('[history] could not read the synced scores', err);
        if (current()) setSummaries([]);
      },
    );
  }, [backend]);

  useEffect(() => {
    alive.current = true;
    reloadLocal();
    loadSummaries();
    // Sign-in can finish after this screen opens; the synced scores only exist once it has.
    let off = () => {};
    try {
      off = backend.onUser((next) => {
        setUser(next);
        loadSummaries();
      });
    } catch (err) {
      console.error('[history] could not watch the sign-in state', err);
    }
    return () => {
      alive.current = false;
      if (localTimer.current !== null) clearTimeout(localTimer.current);
      localTimer.current = null;
      off();
    };
  }, [backend, reloadLocal, loadSummaries]);

  // Until this browser's own sessions are in, a synced row cannot be told apart from a session
  // whose transcript is right here: show nothing rather than "Scores only" for a moment.
  const entries = useMemo(() => {
    if (local.status === 'loading') return [];
    const kept = <T extends { id: string }>(list: readonly T[]) => list.filter((item) => !gone.has(item.id));
    return mergeHistory(kept(local.status === 'ready' ? local.records : []), kept(summaries ?? []));
  }, [local, summaries, gone]);

  const remove = useCallback(async (entry: HistoryEntry): Promise<DeleteFailure | null> => {
    if (entry.record) {
      try {
        await archive.deleteSession(entry.id);
      } catch (err) {
        console.error('[history] could not delete the session', err);
        return 'local';
      }
      if (alive.current) {
        setLocal((prev) => (prev.status === 'ready'
          ? { status: 'ready', records: prev.records.filter((r) => r.id !== entry.id) }
          : prev));
      }
    }
    // Always asked, even when no synced copy is listed: the list may not have loaded yet, and a
    // copy left behind would bring the session back as a "Scores only" row.
    const request = Promise.resolve().then(() => backend.deleteSummary(entry.id));
    // Logged whenever it fails, also after this screen has stopped waiting for it.
    request.catch((err: unknown) => { console.error('[history] could not delete the synced scores', err); });
    if (!alive.current) return null;
    const waited = await waitFor(request, SYNC_WAIT_MS);
    // The contract says it never rejects. Only a copy this screen knows of is reported as left over.
    if (waited === 'failed' && entry.synced) return 'synced';
    if (alive.current) {
      setGone((prev) => new Set(prev).add(entry.id));
      setSummaries((prev) => prev && prev.filter((summary) => summary.id !== entry.id));
    }
    return null;
  }, [archive, backend]);

  return {
    localStatus: local.status,
    syncedLoaded: summaries !== null,
    user,
    entries,
    reloadLocal,
    remove,
  };
}
