import { useEffect, useMemo, useRef, useState } from 'react';
import type { BackendUser, Dimension, HistoryScreenProps } from '@/contracts';
import { DIMENSIONS, DIMENSION_LABELS } from '@/contracts';
import { mmss } from '@/shared/format';
import { Boundary } from '@/ui/report/Boundary';
import { Dialog } from '@/ui/report/Dialog';
import { MAX_SCORE, formatDateTime, onDeviceShare, percent, plural } from '@/ui/report/format';
import { trendPoints } from './merge';
import type { HistoryEntry } from './merge';
import { SessionDetail } from './SessionDetail';
import { Trend } from './Trend';
import { useHistory } from './useHistory';
import type { DeleteFailure } from './useHistory';
import '@/ui/report/report.css';
import './history.css';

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

function syncNote(user: BackendUser | null): string {
  const base = 'Full sessions (transcript, code and report) are saved in this browser only.';
  if (!user) return `${base} You are not signed in, so no scores are synced.`;
  if (user.anonymous) return `${base} Scores and timings are also saved online, under this browser's guest account.`;
  return `${base} Scores and timings are synced to your account and show up on your other devices.`;
}

/** Past sessions: the ones saved in this browser, merged with the scores synced from elsewhere. */
export function HistoryScreen({ onBack }: HistoryScreenProps) {
  const { entries, localStatus, syncedLoaded, user, reloadLocal, remove } = useHistory();
  const [openId, setOpenId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<HistoryEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<DeleteFailure | null>(null);

  const main = useRef<HTMLElement>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const shownId = useRef<string | null>(null);
  // A ref, not the state: two clicks can land before the first re-render.
  const deletingNow = useRef(false);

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
    setDeleteError(null);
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
    setDeleteError(null);
    void remove(entry).then((failed) => {
      deletingNow.current = false;
      setDeleting(false);
      if (failed === null) {
        setToDelete(null);
        setOpenId((id) => (id === entry.id ? null : id));
        return;
      }
      setDeleteError(failed);
      // The copy in this browser is gone; what is left is the synced row, and Delete can be tried again on it.
      if (failed === 'synced') setToDelete({ ...entry, record: null });
    });
  };

  const loading = localStatus === 'loading';
  // When this browser's storage cannot be read, nobody knows what a row still has here: no Delete.
  const canDelete = localStatus === 'ready';
  const empty = !loading && entries.length === 0;

  let body;
  if (opened) {
    body = (
      <>
        <div className="hs-bar">
          <button type="button" className="btn" onClick={close}>← All sessions</button>
          <span className="grow" />
          {canDelete && (
            <button type="button" className="btn hs-danger" onClick={() => askDelete(opened)}>
              {opened.record ? 'Delete this session' : 'Delete these scores'}
            </button>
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

        {localStatus === 'error' && (
          <div className="rp-banner" role="alert">
            <p>The sessions saved in this browser could not be read. Synced scores are still shown.</p>
            <button type="button" className="btn" onClick={reloadLocal}>Try again</button>
          </div>
        )}
        {loading && <p className="muted" role="status">Loading your sessions…</p>}

        {empty && localStatus !== 'error' && (
          <div className="hs-empty">
            <h3>No sessions yet</h3>
            <p className="muted">
              Finish an interview and its report shows up here, with your scores over time.
              {!syncedLoaded && ' Still checking for synced scores…'}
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
                    {canDelete && (
                      <button
                        type="button"
                        className="btn ghost hs-danger"
                        onClick={() => askDelete(entry)}
                        aria-label={`Delete ${entry.record ? '' : 'the synced scores of '}${entry.problemTitle}, ${formatDateTime(entry.startedAt)}`}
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
          <h2 id="hs-delete-title">{toDelete.record ? 'Delete this session?' : 'Delete these synced scores?'}</h2>
          <p id="hs-delete-desc">
            {toDelete.problemTitle}, {formatDateTime(toDelete.startedAt)}.{' '}
            {toDelete.record
              ? 'Its transcript, code and report are removed from this browser and cannot be recovered.'
              : 'Only its scores are in your synced history; they are removed from it and cannot be recovered. '
                + 'A full copy of the session on another device is not touched.'}
            {toDelete.record && user && ' Any scores synced for it are deleted too.'}
          </p>
          {deleteError === 'local' && <p className="rp-warn" role="alert">The session could not be deleted. Try again.</p>}
          {deleteError === 'synced' && (
            <p className="rp-warn" role="alert">
              The session was removed from this browser, but its synced scores could not be deleted. Try again.
            </p>
          )}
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
