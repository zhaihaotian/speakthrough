import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import type { ReportViewProps } from '@/contracts';
import { DIMENSIONS, DIMENSION_LABELS } from '@/contracts';
import { mmss } from '@/shared/format';
import { CopyButton } from './CopyButton';
import { belowPassMark, formatDateTime, nearestLine, styleLabel } from './format';
import type { Jump } from './format';
import { reportToMarkdown } from './markdown';
import { ChecklistCard } from './sections/ChecklistCard';
import { FluentCard, PhrasesCard, SayItBetterCard, TurnCoachingCard } from './sections/Coaching';
import { HybridCard } from './sections/HybridCard';
import { ScoreCards } from './sections/ScoreCards';
import { Solutions } from './sections/Solutions';
import { Transcript } from './sections/Transcript';
import type { JumpTarget } from './sections/Transcript';
import './report.css';

interface ReportBodyProps extends ReportViewProps {
  /** Extra header buttons (the report screen adds History). */
  actions?: ReactNode;
  /** Shown above the scores (the offline notice of a deferred report). */
  banner?: ReactNode;
}

function verdict(report: ReportViewProps['report']): string {
  const below = belowPassMark(report.scores);
  if (below.length > 0) return `Below the pass mark on ${below.map((d) => DIMENSION_LABELS[d]).join(', ')}.`;
  const scored = new Set(report.scores.map((s) => s.dimension));
  // "At or above the pass mark on every scored dimension" would be vacuously true here.
  if (!DIMENSIONS.some((d) => scored.has(d))) return 'No dimension was scored in this report.';
  return DIMENSIONS.every((d) => scored.has(d))
    ? 'At or above the pass mark on all five dimensions.'
    : 'At or above the pass mark on every dimension that was scored.';
}

/** The report itself. ReportView is this without the extras; the report screen passes them. */
export function ReportBody({ report, lines, onAgain, actions, banner }: ReportBodyProps) {
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [target, setTarget] = useState<JumpTarget | null>(null);
  const [manualCopy, setManualCopy] = useState<string | null>(null);

  const jump = useCallback<Jump>((sec) => {
    const line = nearestLine(lines, sec);
    if (!line) return;
    setTranscriptOpen(true);
    setTarget((prev) => ({ id: line.id, n: (prev?.n ?? 0) + 1 }));
  }, [lines]);
  const onJump = lines.length > 0 ? jump : null;
  const local = report.source === 'local';

  return (
    <div className="rp-report">
      <div className="rhead">
        <h2>Interview report</h2>
        {local
          ? <span className="badge plain" data-source="local">On-device report · fixed rules</span>
          : <span className="badge cloud" data-source="cloud">☁ Cloud report</span>}
        <span className="grow" />
        <div className="rp-actions">
          <CopyButton label="Copy as Markdown" getText={() => reportToMarkdown(report, lines)} onBlocked={setManualCopy} />
          {actions}
          {onAgain && <button type="button" className="btn primary" onClick={onAgain}>Practice again</button>}
        </div>
      </div>
      <p className="rp-sub muted">
        <span>{report.problemTitle} · {mmss(report.durationSec)} · pass mark is 2 on every dimension</span>
        <span>{formatDateTime(report.startedAt)} · {styleLabel(report.style)}</span>
      </p>

      {manualCopy !== null && (
        <div className="rp-manual" role="group" aria-label="Report as Markdown">
          <p>The browser did not allow access to the clipboard. Select the text below and copy it.</p>
          <textarea className="mono" readOnly rows={8} value={manualCopy} onFocus={(e) => e.currentTarget.select()} aria-label="Report as Markdown" />
          <button type="button" className="btn" onClick={() => setManualCopy(null)}>Close</button>
        </div>
      )}
      {banner}
      {local && (
        <p className="rp-note">
          Scored on this device by fixed rules, not by an AI model.{' '}
          {report.turnCoaching && report.turnCoaching.length > 0
            ? 'The written feedback of the full report is not included.'
            : 'The written coaching of the full report is not included.'}
        </p>
      )}

      <ScoreCards scores={report.scores} onJump={onJump} />
      <section className="card rp-overall" aria-labelledby="rp-overall">
        <h3 id="rp-overall">Overall</h3>
        <p>{verdict(report)}</p>
        {report.summary.trim() && <p>{report.summary}</p>}
      </section>

      <div className="rgrid">
        <div className="rleft">
          <Solutions solutions={report.solutions} followUps={report.followUps} onJump={onJump} />
          {/* Wave 12 (U1): the per-turn coaching when the report has it; a report saved before it keeps the old list. */}
          {report.turnCoaching
            ? <TurnCoachingCard turns={report.turnCoaching} source={report.coachingSource ?? null} onJump={onJump} />
            : <SayItBetterCard items={report.sayItBetter} emptyNote={local ? null : 'No rewrites were suggested for this session.'} />}
          <FluentCard text={report.nativeWalkthrough} />
          <PhrasesCard phrases={report.howToSay} onJump={onJump} />
        </div>
        <div className="rleft">
          <ChecklistCard checklist={report.checklist} hintsUsed={report.hintsUsed} onJump={onJump} />
          <HybridCard hybrid={report.hybrid} cloudNote={report.cloudNote} />
          {report.nextTime.trim() && (
            <section className="card" aria-labelledby="rp-next">
              <h3 id="rp-next">Next time</h3>
              <p className="rp-text">{report.nextTime}</p>
            </section>
          )}
          {report.selfAssessment?.trim() && (
            <section className="card" aria-labelledby="rp-self">
              <h3 id="rp-self">Your self-assessment</h3>
              <blockquote className="rp-quote">{report.selfAssessment}</blockquote>
            </section>
          )}
        </div>
      </div>

      <Transcript
        lines={lines}
        open={transcriptOpen}
        onToggle={(open) => {
          setTranscriptOpen(open);
          // Closing by hand forgets the last jump, so reopening does not scroll back to it.
          if (!open) setTarget(null);
        }}
        target={target}
      />
    </div>
  );
}

/** Pure view of one report. Also used by History for past sessions. */
export function ReportView(props: ReportViewProps) {
  return <ReportBody {...props} />;
}
