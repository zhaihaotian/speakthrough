import { useEffect, useId, useRef, useState } from 'react';
import type { MeterSnapshot, PrivacyEntry, SpeechEngine } from '@/contracts';
import { mmss } from '@/shared/format';
import { ENGINE_LABEL, meterText, taskRows, voiceNote } from './format';

export interface HybridMeterProps {
  meter: MeterSnapshot;
  /** The session's call log (SessionView.privacyLog). */
  calls: PrivacyEntry[];
  speechEngine: SpeechEngine | null;
}

/**
 * The ⚡ / ☁ / 🔊 counter in the app bar and its "Where the AI ran" panel. Every number and every
 * device / cloud label is read from telemetry (the snapshot and the call log). The voice has a
 * badge of its own: lines read aloud are not model inference and must not inflate the cloud count.
 */
export function HybridMeter({ meter, calls, speechEngine }: HybridMeterProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const text = meterText(meter);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e: PointerEvent) => {
      const wrap = wrapRef.current;
      if (wrap && e.target instanceof Node && !wrap.contains(e.target)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className="meterwrap" ref={wrapRef}>
      <button
        type="button"
        ref={buttonRef}
        className="meter"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={text.label}
        title="Where the AI ran"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="badge local">{text.local}<Average value={text.localAvg} /></span>
        <span className="badge cloud">{text.cloud}<Average value={text.cloudAvg} /></span>
        <span className="badge plain voice">{text.voice}</span>
      </button>
      {open && <MeterPanel id={panelId} meter={meter} calls={calls} speechEngine={speechEngine} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** " · avg 0.6s". The word "avg" is its own element so a narrow app bar can drop it and keep the number. */
function Average({ value }: { value: string | null }) {
  if (value === null) return null;
  return <>{' · '}<span className="avgword">avg </span>{value}</>;
}

/** One row of the call log: a run of the same call in a row, at the time of its latest one. */
interface CallRun {
  /** Index of the run's first call in the log: stable while the run grows. */
  key: number;
  entry: PrivacyEntry;
  count: number;
}

/**
 * Runs of the same call (a live caption every second or two) as one row with a count, so that every
 * call the meter counts is listed without burying the others.
 */
function callRuns(calls: PrivacyEntry[]): CallRun[] {
  const runs: CallRun[] = [];
  calls.forEach((entry, i) => {
    const last = runs.at(-1);
    if (last && last.entry.where === entry.where && last.entry.what === entry.what) {
      last.entry = entry;
      last.count += 1;
    } else {
      runs.push({ key: i, entry, count: 1 });
    }
  });
  return runs;
}

function MeterPanel({ id, meter, calls, speechEngine, onClose }: HybridMeterProps & { id: string; onClose(): void }) {
  const rows = taskRows(meter);
  // Newest first, so the latest entry is visible without scrolling the small panel.
  const log = callRuns(calls).reverse();
  return (
    <div className="aipanel card" id={id} role="dialog" aria-label="Where the AI ran">
      <div className="aipanel-head">
        <h3>Where the AI ran</h3>
        <button type="button" className="aipanel-close" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <p className="aipanel-sum">
        AI inference: {meter.onDevice} on this device · {meter.cloud} in the cloud
      </p>
      {speechEngine !== null && <p className="aipanel-engine">Speech recognition: {ENGINE_LABEL[speechEngine]}</p>}
      {rows.length === 0 ? (
        <p className="muted">No AI calls yet.</p>
      ) : (
        <table className="aipanel-table">
          <thead>
            <tr>
              <th scope="col">Task</th>
              <th scope="col" title="On this device">⚡</th>
              <th scope="col" title="In the cloud">☁</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.task}>
                <th scope="row">{row.label}</th>
                <td>{row.onDevice}</td>
                <td>{row.cloud}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3>Interviewer's voice</h3>
      <p className="aipanel-voice">{voiceNote(meter)}</p>
      <h3>Calls this session</h3>
      {log.length === 0 ? (
        <p className="muted">Nothing yet.</p>
      ) : (
        <ul className="aipanel-log">
          {log.map(({ key, entry, count }) => (
            <li key={key}>
              <span className="mono muted">{mmss(entry.t)}</span>
              {entry.where === 'cloud'
                ? <span className="badge cloud">☁ cloud</span>
                : <span className="badge local">⚡ on device</span>}
              <span className="what">{count > 1 ? `${entry.what} ×${count}` : entry.what}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
