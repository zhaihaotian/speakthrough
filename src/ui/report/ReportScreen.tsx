import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ReportScreenProps, ReportState } from '@/contracts';
import { useOnline, useSession } from '@/app/context';
import { mmss } from '@/shared/format';
import { Boundary } from './Boundary';
import { ConfirmDialog } from './ConfirmDialog';
import { ReportBody } from './ReportView';
import './report.css';

/** The truthful promise on the progress screen; past this the screen says it is running late. */
const USUAL_SEC = 30;
/** How long a passed-on consent may sit unanswered before the user is asked directly. */
const STUCK_MS = 4000;

function Generating({ label, promise }: { label: string; promise: boolean }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const id = setInterval(() => setSec(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="rp-panel" role="status" aria-live="polite">
      <h2>{label}</h2>
      <div className="rp-progress" aria-hidden="true"><i /></div>
      {promise && (
        <p>
          {sec <= USUAL_SEC
            ? 'Usually under 30 seconds.'
            : 'This is taking longer than usual. The cloud model is still working on it.'}
        </p>
      )}
      {/* The counter is not announced every second; it is there for the eyes. */}
      <p className="muted mono" aria-hidden="true">{mmss(sec)}</p>
    </div>
  );
}

interface FailedProps {
  error: string | null;
  online: boolean;
  onRetry: () => void;
  onLocal: () => void;
}

function Failed({ error, online, onRetry, onLocal }: FailedProps) {
  return (
    <div className="rp-panel" role="alert">
      <h2>The report could not be generated</h2>
      <p className="rp-errtext">{error?.trim() || 'The cloud model did not return a report.'}</p>
      <p className="muted">
        Your interview is still open in this tab. Try again, or use the shorter on-device report:
        it is made by fixed rules and needs no connection.
      </p>
      {!online && <p className="rp-warn">You're offline right now, so a retry will not work until you reconnect.</p>}
      <div className="rp-choices">
        <button type="button" className="btn primary" onClick={onRetry}>Retry</button>
        <button type="button" className="btn" onClick={onLocal}>Use the on-device report</button>
      </div>
    </div>
  );
}

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * Everything after the interview, driven by session.report.state: the upload consent, the wait,
 * a failure, the offline short report, the report.
 */
export function ReportScreen({ session, onAgain, onHistory }: ReportScreenProps) {
  const view = useSession(session);
  const online = useOnline();
  const { actions } = session;
  const { state, payload, report, error } = view.report;
  const main = useRef<HTMLElement>(null);

  // A deferred report is turned into the full one later. The upload still needs the same consent,
  // so "Generate the full report" opens the dialog first. If the session then asks for consent
  // itself (state 'confirm') for the very same payload, the answer already given is passed on
  // instead of asking twice. A payload that differs in any way is shown again.
  const payloadText = useMemo(() => (payload ? JSON.stringify(payload) : null), [payload]);
  const [askLater, setAskLater] = useState(false);
  const [approved, setApproved] = useState<string | null>(null);
  const passOn = state === 'confirm' && approved !== null && approved === payloadText;

  const passedOn = useRef(false);

  useEffect(() => {
    if (!passOn) {
      passedOn.current = false;
      if (state !== 'deferred') setAskLater(false);
      if (state !== 'deferred' && state !== 'confirm') setApproved(null);
      return undefined;
    }
    if (!passedOn.current) {
      passedOn.current = true; // one approval, one upload
      try {
        actions.confirmReport();
      } catch (err) {
        console.error('[report] the session refused the confirmation', err);
        setApproved(null);
        return undefined;
      }
    }
    // If the session does not move on, drop the approval so the dialog is there to answer again.
    const id = setTimeout(() => setApproved(null), STUCK_MS);
    return () => clearTimeout(id);
  }, [passOn, state, actions]);

  const dialog = (state === 'confirm' && !passOn) || (state === 'deferred' && askLater);

  // Each stage replaces the whole screen: move focus to it so the keyboard and screen readers follow.
  // Only on a change of stage: closing the "generate later" dialog hands focus back to its button.
  const shown = useRef<ReportState | null>(null);
  useEffect(() => {
    if (shown.current === state) return;
    shown.current = state;
    if (state !== 'confirm') main.current?.focus({ preventScroll: true });
  }, [state]);

  const generateLater = () => {
    if (payload) setAskLater(true);
    else actions.retryReport(); // nothing to preview here: the session must ask before it sends
  };

  const history = <button type="button" className="btn" onClick={onHistory}>History</button>;

  let body: ReactNode;
  if (state === 'confirm' && !passOn) {
    body = (
      <div className="rp-panel">
        <h2>Interview finished</h2>
        <p className="muted">Choose how your report is made.</p>
      </div>
    );
  } else if (state === 'generating' || passOn) {
    body = <Generating label="Writing your report in the cloud…" promise />;
  } else if (state === 'none') {
    body = <Generating label="Wrapping up the interview…" promise={false} />;
  } else if (state === 'error') {
    body = <Failed error={error} online={online} onRetry={() => actions.retryReport()} onLocal={() => actions.declineReport()} />;
  } else if (!report) {
    body = (
      <div className="rp-panel" role="alert">
        <h2>The report is missing</h2>
        <p className="muted">The session ended without a report to show.</p>
        <div className="rp-choices">
          <button type="button" className="btn primary" onClick={onAgain}>Practice again</button>
          {history}
        </div>
      </div>
    );
  } else {
    const banner = state === 'deferred' ? (
      <div className="rp-banner" role="status">
        <p>
          {online
            ? "You're back online. This is the short on-device report from when you were offline."
            : "You're offline. This is the short on-device report. Generate the full report when you're back online."}
        </p>
        {online && <button type="button" className="btn primary" onClick={generateLater}>Generate the full report</button>}
      </div>
    ) : null;
    body = (
      <Boundary
        key={report.id + report.source}
        fallback={(
          <div className="rp-panel" role="alert">
            <h2>This report could not be displayed</h2>
            <p className="muted">Something in it is not in the shape this screen expects.</p>
            <div className="rp-choices">
              <button type="button" className="btn primary" onClick={onAgain}>Practice again</button>
              {history}
            </div>
          </div>
        )}
      >
        <ReportBody report={report} lines={view.lines} onAgain={onAgain} actions={history} banner={banner} />
      </Boundary>
    );
  }

  return (
    <div className="app rp-screen">
      <header className="appbar">
        <div className="logo">Speak<span>through</span></div>
        <div className="ptitle">{view.problem.title} · {cap(view.problem.difficulty)} · Python</div>
        <div className="spacer" />
        <div className="timer mono" title="Length of the interview">{mmss(view.elapsedSec)}</div>
      </header>
      <main className="view show" ref={main} tabIndex={-1} inert={dialog}>
        {body}
      </main>
      {state === 'confirm' && !passOn && (
        <ConfirmDialog
          payload={payload}
          online={online}
          cloudMode={view.cloudMode}
          when="first"
          onSend={() => actions.confirmReport()}
          onKeep={() => actions.declineReport()}
        />
      )}
      {state === 'deferred' && askLater && (
        <ConfirmDialog
          payload={payload}
          online={online}
          cloudMode={view.cloudMode}
          when="later"
          onSend={() => {
            setApproved(payloadText);
            setAskLater(false);
            actions.retryReport();
          }}
          onKeep={() => setAskLater(false)}
        />
      )}
    </div>
  );
}
