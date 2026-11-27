import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ReportScreenProps, ReportState } from '@/contracts';
import { useOnline, useSession } from '@/app/context';
import { mmss } from '@/shared/format';
import { Boundary } from './Boundary';
import { ReportBody } from './ReportView';
import './report.css';

/** The truthful promise on the progress screen; past this the screen says it is running late. */
const USUAL_SEC = 30;

interface GeneratingProps {
  label: string;
  /** Show the "usually under 30 seconds" line (only true of the report itself). */
  promise: boolean;
  /** What the session says it is doing right now (a retry after a busy cloud model), if anything. */
  note?: string | null;
}

function Generating({ label, promise, note }: GeneratingProps) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const id = setInterval(() => setSec(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  const progress = note?.trim() ?? '';
  const late = promise && sec > USUAL_SEC;
  return (
    <div className="rp-panel">
      <div role="status" aria-live="polite">
        <h2>{label}</h2>
        <div className="rp-progress" aria-hidden="true"><i /></div>
        {progress !== '' && <p className="rp-gennote">{progress}</p>}
        {/* The usual time is no promise once the session reports a retry. */}
        {promise && !late && progress === '' && <p>Usually under 30 seconds.</p>}
        {late && <p>This is taking longer than usual.</p>}
        {/* The counter is not announced every second; it is there for the eyes. */}
        <p className="muted mono" aria-hidden="true">{mmss(sec)}</p>
      </div>
    </div>
  );
}

interface FailedProps {
  error: string | null;
  online: boolean;
  onRetry: () => void;
}

function Failed({ error, online, onRetry }: FailedProps) {
  return (
    <div className="rp-panel" role="alert">
      <h2>The report could not be generated</h2>
      <p className="rp-errtext">{error?.trim() || 'The cloud model did not return a report.'}</p>
      <p className="muted">Your interview is still open in this tab. Retry sends the same request again.</p>
      {!online && <p className="rp-warn">You're offline right now, so a retry will not work until you reconnect.</p>}
      <div className="rp-choices">
        <button type="button" className="btn primary" onClick={onRetry}>Retry</button>
      </div>
    </div>
  );
}

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** Everything after the interview, driven by session.report.state: the wait, a failure with Retry, the report. */
export function ReportScreen({ session, onAgain, onHistory }: ReportScreenProps) {
  const view = useSession(session);
  const online = useOnline();
  const { actions } = session;
  const { state, report, error, note } = view.report;
  const main = useRef<HTMLElement>(null);

  // Each stage replaces the whole screen: move focus to it so the keyboard and screen readers follow.
  const shown = useRef<ReportState | null>(null);
  useEffect(() => {
    if (shown.current === state) return;
    shown.current = state;
    main.current?.focus({ preventScroll: true });
  }, [state]);

  const history = <button type="button" className="btn" onClick={onHistory}>History</button>;

  let body: ReactNode;
  if (state === 'generating') {
    // Keyed so the clock starts at zero for each wait, whatever was on screen before.
    body = <Generating key="cloud" label="Writing your report in the cloud…" promise note={note} />;
  } else if (state === 'none') {
    body = <Generating key="wrap" label="Wrapping up the interview…" promise={false} />;
  } else if (state === 'error') {
    body = <Failed error={error} online={online} onRetry={() => actions.retryReport()} />;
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
    body = (
      <Boundary
        key={report.id}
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
        <ReportBody report={report} lines={view.lines} onAgain={onAgain} actions={history} />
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
      <main className="view show" ref={main} tabIndex={-1}>
        {body}
      </main>
    </div>
  );
}
