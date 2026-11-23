import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Backend, BackendUser, Dimension, HistoryScreenProps, SessionRecord, SessionSummary } from '@/contracts';
import { DIMENSIONS, DIMENSION_LABELS } from '@/contracts';
import { useServices } from '@/app/context';
import { mmss } from '@/shared/format';
import { Boundary } from '@/ui/report/Boundary';
import { Dialog } from '@/ui/report/Dialog';
import { MAX_SCORE, formatDateTime, onDeviceShare, percent, plural } from '@/ui/report/format';
import { mergeHistory, trendPoints } from './merge';
import type { HistoryEntry } from './merge';
import { SessionDetail } from './SessionDetail';
import { Trend } from './Trend';
import '@/ui/report/report.css';
import './history.css';

type Local =
  | { status: 'loading' }
  | { status: 'ready'; records: SessionRecord[] }
  | { status: 'error' };

const SHORT: Record<Dimension, string> = {
  clarify: 'Clarify', solve: 'Solve', code: 'Code', verify: 'Verify', communicate: 'Comm.',
};
const PIPS = Array.from({ length: MAX_SCORE }, (_, i) => i + 1);

function MiniScores({ entry }: { entry: HistoryEntry }) {
  const scores = entry.scores;
  if (!scores) return <span className="hs-scores muted">No scores</span>;
  return (
    <span className="hs-scores">
      {DIMENSIONS.map((d) => (
        <span className="hs-dim" key={d} title={`${DIMENSION_LABELS[d]}: ${scores[d] > 0 ? `${scores[d]} / ${MAX_SCORE}` : 'not scored'}`}>
          <span className="hs-pips" aria-hidden="true">
            {PIPS.map((k) => <i key={k} className={k <= scores[d] ? 'on' : undefined} />)}
          </span>
          <span className="hs-dimname" aria-hidden="true">{SHORT[d]}</span>
          <span className="sr-only">{DIMENSION_LABELS[d]} {scores[d] > 0 ? `${scores[d]} of ${MAX_SCORE}` : 'not scored'}. </span>
        </span>
      ))}
    </span>
  );
}

function Share({ entry }: { entry: HistoryEntry }) {
  const share = entry.hybrid ? onDeviceShare(entry.hybrid.onDevice, entry.hybrid.cloud) : null;
  if (share === null) return <span className="badge plain">no AI calls</span>;
  return share > 0
    ? <span className="badge local">⚡ {percent(share)} on-device</span>
    : <span className="badge cloud">☁ 0% on-device</span>;
}

/** Firebase may have failed to start (the app still works on-device): then nobody is signed in. */
function currentUser(backend: Backend): BackendUser | null {
  try {
    return backend.user();
  } catch {
    return null;
  }
}

function syncNote(user: BackendUser | null): string {
  const base = 'Full sessions (transcript, code and report) are saved in this browser only.';
  if (!user) return `${base} You are not signed in, so no scores are synced.`;
  if (user.anonymous) return `${base} Scores and timings are also kept in this browser's guest account.`;
  return `${base} Scores and timings are synced to your account and show up on your other devices.`;
}

/** Past sessions: the ones saved in this browser, merged with the scores synced from elsewhere. */
export function HistoryScreen({ onBack }: HistoryScreenProps) {
  const { archive, backend } = useServices();
  const [local, setLocal] = useState<Local>({ status: 'loading' });
  const [summaries, setSummaries] = useState<SessionSummary[] | null>(null);
  const [user, setUser] = useState<BackendUser | null>(() => currentUser(backend));
  const [openId, setOpenId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<HistoryEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);

  // Late answers from a superseded load, or after leaving the screen, are dropped.
  const alive = useRef(true);
  const localLoad = useRef(0);
  const summaryLoad = useRef(0);
  const main = useRef<HTMLElement>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const shownId = useRef<string | null>(null);
  // A ref, not the state: two clicks can land before the first re-render.
  const deletingNow = useRef(false);

  const loadLocal = useCallback(() => {
    const load = ++localLoad.current;
    const current = () => alive.current && localLoad.current === load;
    setLocal({ status: 'loading' });
    Promise.resolve().then(() => archive.listSessions()).then(
      (records) => { if (current()) setLocal({ status: 'ready', records }); },
      (err: unknown) => {
        console.error('[history] could not read the sessions saved on this device', err);
        if (current()) setLocal({ status: 'error' });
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
    loadLocal();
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
      off();
    };
  }, [backend, loadLocal, loadSummaries]);

  const entries = useMemo(
    () => mergeHistory(local.status === 'ready' ? local.records : [], summaries ?? []),
    [local, summaries],
  );
  const points = useMemo(() => trendPoints(entries), [entries]);
  const opened = openId === null ? null : entries.find((e) => e.id === openId) ?? null;

  const openedId = opened?.id ?? null;

  // Moving between the list and a session swaps the whole view: take focus along. Back in the
  // list, focus returns to the row that was open (or to the page, if that row is gone).
  useEffect(() => {
    const before = shownId.current;
    shownId.current = openedId;
    if (openedId !== null) main.current?.focus({ preventScroll: true });
    else if (before !== null) (rowButtons.current.get(before) ?? main.current)?.focus({ preventScroll: true });
  }, [openedId]);

  // A deleted row takes its Delete button with it; do not leave the keyboard on nothing.
  useEffect(() => {
    if (toDelete === null && document.activeElement === document.body) main.current?.focus({ preventScroll: true });
  }, [toDelete]);

  const open = (id: string) => setOpenId(id);
  const close = () => setOpenId(null);

  const askDelete = (entry: HistoryEntry) => {
    setDeleteError(false);
    setToDelete(entry);
  };
  const cancelDelete = () => {
    if (!deletingNow.current) setToDelete(null);
  };
  const confirmDelete = () => {
    const entry = toDelete;
    if (!entry || deletingNow.current) return;
    deletingNow.current = true;
    setDeleting(true);
    setDeleteError(false);
    Promise.resolve().then(() => archive.deleteSession(entry.id)).then(
      () => {
        deletingNow.current = false;
        if (!alive.current) return;
        setDeleting(false);
        setToDelete(null);
        setLocal((prev) => (prev.status === 'ready'
          ? { status: 'ready', records: prev.records.filter((r) => r.id !== entry.id) }
          : prev));
        // Its scores may still be in the synced history; the row then stays as "scores only".
        setOpenId((id) => (id === entry.id ? null : id));
      },
      (err: unknown) => {
        console.error('[history] could not delete the session', err);
        deletingNow.current = false;
        if (!alive.current) return;
        setDeleting(false);
        setDeleteError(true);
      },
    );
  };

  const loading = local.status === 'loading';
  const empty = !loading && entries.length === 0;

  let body;
  if (opened) {
    body = (
      <>
        <div className="hs-bar">
          <button type="button" className="btn" onClick={close}>← All sessions</button>
          <span className="grow" />
          {opened.record && (
            <button type="button" className="btn hs-danger" onClick={() => askDelete(opened)}>Delete from this device</button>
          )}
        </div>
        <Boundary
          key={opened.id}
          fallback={(
            <p className="rp-banner" role="alert">
              This session could not be displayed. It may have been saved by an older version of the app.
            </p>
          )}
        >
          <SessionDetail entry={opened} />
        </Boundary>
      </>
    );
  } else {
    body = (
      <div className="hs-page">
        <div className="rhead">
          <h2>History</h2>
          {!loading && entries.length > 0 && <span className="muted">{plural(entries.length, 'session')}</span>}
        </div>
        <p className="rp-sub muted">{syncNote(user)}</p>

        {local.status === 'error' && (
          <div className="rp-banner" role="alert">
            <p>The sessions saved in this browser could not be read. Synced scores are still shown.</p>
            <button type="button" className="btn" onClick={loadLocal}>Try again</button>
          </div>
        )}
        {loading && <p className="muted" role="status">Loading your sessions…</p>}

        {empty && local.status !== 'error' && (
          <div className="hs-empty">
            <h3>No sessions yet</h3>
            <p className="muted">
              Finish an interview and its report shows up here, with your scores over time.
              {summaries === null && ' Still checking for synced scores…'}
            </p>
            <button type="button" className="btn primary" onClick={onBack}>Start practicing</button>
          </div>
        )}

        {entries.length > 0 && (
          <>
            <Trend points={points} onOpen={open} />
            <ul className="hs-list" aria-label="Past sessions">
              {entries.map((entry) => (
                <li className="hs-row" key={entry.id} data-entry={entry.id}>
                  <button
                    type="button"
                    className="hs-open"
                    ref={(node) => {
                      if (node) rowButtons.current.set(entry.id, node);
                      else rowButtons.current.delete(entry.id);
                    }}
                    onClick={() => open(entry.id)}
                  >
                    <span className="hs-title">{entry.problemTitle}</span>
                    <span className="hs-date">{formatDateTime(entry.startedAt)} · {mmss(entry.durationSec)}</span>
                  </button>
                  <MiniScores entry={entry} />
                  <span className="hs-avg">
                    {entry.average !== null ? <><b>{entry.average.toFixed(1)}</b> avg</> : '–'}
                  </span>
                  <span className="hs-hints">{plural(entry.hintsUsed, 'hint')}</span>
                  <Share entry={entry} />
                  <span className="hs-tags">
                    {!entry.record && <span className="badge plain" title="The transcript is not saved in this browser">Scores only</span>}
                    {entry.record && entry.source === 'local' && <span className="badge plain" title="Made on this device by fixed rules">Short report</span>}
                  </span>
                  <span className="hs-acts">
                    {entry.record && (
                      <button
                        type="button"
                        className="btn ghost hs-danger"
                        onClick={() => askDelete(entry)}
                        aria-label={`Delete ${entry.problemTitle}, ${formatDateTime(entry.startedAt)}`}
                      >
                        Delete
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="app hs-screen">
      <header className="appbar">
        <div className="logo">Speak<span>through</span></div>
        <div className="ptitle">History</div>
        <div className="spacer" />
        <button type="button" className="btn" onClick={onBack}>← Back</button>
      </header>
      <main className="view show" ref={main} tabIndex={-1} inert={toDelete !== null}>
        {body}
      </main>
      {toDelete && (
        <Dialog labelledBy="hs-delete-title" describedBy="hs-delete-desc" onEscape={cancelDelete}>
          <h2 id="hs-delete-title">Delete this session from this device?</h2>
          <p id="hs-delete-desc">
            {toDelete.problemTitle}, {formatDateTime(toDelete.startedAt)}. Its transcript, code and report are
            removed from this browser and cannot be recovered.
            {toDelete.synced && ' The scores that were synced stay in your history.'}
          </p>
          {deleteError && <p className="rp-warn" role="alert">The session could not be deleted. Try again.</p>}
          <div className="rp-choices">
            <button type="button" className="btn hs-danger" aria-disabled={deleting} onClick={confirmDelete}>
              {deleting ? 'Deleting…' : 'Delete'}
            </button>
            <button type="button" className="btn" aria-disabled={deleting} onClick={cancelDelete}>Cancel</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
