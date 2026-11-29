import { useState } from 'react';
import { DIMENSIONS, DIMENSION_LABELS } from '@/contracts';
import { mmss } from '@/shared/format';
import { Icon } from '@/ui/components/Icon';
import { ReportView } from '@/ui/report';
import { MAX_SCORE, formatDateTime, onDeviceShare, percent, plural } from '@/ui/report/format';
import { Pips } from '@/ui/report/sections/ScoreCards';
import { Transcript } from '@/ui/report/sections/Transcript';
import type { HistoryEntry, Scores } from './merge';

/** The five scores without evidence: all a synced summary carries. */
function ScoresOnly({ scores }: { scores: Scores }) {
  return (
    <div className="scores" role="list" aria-label="Scores">
      {DIMENSIONS.map((d) => (
        <div className="score" role="listitem" key={d}>
          <div className="name">{DIMENSION_LABELS[d]}</div>
          <div className="val">{scores[d] > 0 ? scores[d] : '–'}<small> / {MAX_SCORE}</small></div>
          <Pips value={scores[d]} />
        </div>
      ))}
    </div>
  );
}

function Facts({ entry }: { entry: HistoryEntry }) {
  const share = entry.hybrid ? onDeviceShare(entry.hybrid.onDevice, entry.hybrid.cloud) : null;
  return (
    <p className="muted hs-facts">
      {plural(entry.hintsUsed, 'hint')} used
      {entry.hybrid && <> · <Icon name="device" />{entry.hybrid.onDevice} on-device and <Icon name="cloud" />{entry.hybrid.cloud} cloud AI calls</>}
      {share !== null && <> ({percent(share)} on this device)</>}
    </p>
  );
}

function Head({ entry }: { entry: HistoryEntry }) {
  return (
    <div className="rhead">
      <h2>{entry.problemTitle}</h2>
      <span className="muted">{formatDateTime(entry.startedAt)} · {mmss(entry.durationSec)}</span>
    </div>
  );
}

/** One past session: its full report when it is saved here, otherwise whatever is known about it. */
export function SessionDetail({ entry }: { entry: HistoryEntry }) {
  const [open, setOpen] = useState(true);
  const record = entry.record;

  if (record?.report) return <ReportView report={record.report} lines={record.lines} />;

  if (record) {
    return (
      <div className="rp-report">
        <Head entry={entry} />
        <p className="rp-note">This session was saved without a report, so only its transcript is here.</p>
        {entry.scores && <ScoresOnly scores={entry.scores} />}
        <Facts entry={entry} />
        <Transcript lines={record.lines} open={open} onToggle={setOpen} target={null} />
      </div>
    );
  }

  return (
    <div className="rp-report">
      <Head entry={entry} />
      <p className="rp-note" data-summary-only="true">
        Only the scores of this session were synced. Its transcript, code and report are not saved in this
        browser: they stay on the device where you practiced, unless they were deleted there.
      </p>
      {entry.scores && <ScoresOnly scores={entry.scores} />}
      <Facts entry={entry} />
    </div>
  );
}
