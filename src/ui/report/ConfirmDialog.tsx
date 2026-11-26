import { useEffect, useMemo, useRef, useState } from 'react';
import type { PrivacyEntry, ReportInput } from '@/contracts';
import { mmss } from '@/shared/format';
import { Dialog } from './Dialog';
import { Disclosure } from './Disclosure';
import { WHO_MATTERS, plural, styleLabel, whoLabel } from './format';
import { alreadyInCloud, formatBytes, summarisePayload } from './payload';

interface ConfirmDialogProps {
  /** Exactly what would be uploaded. Null means there is nothing to show, so nothing can be sent. */
  payload: ReportInput | null;
  online: boolean;
  /** What the candidate said already went to the cloud during the interview (no ready on-device model). */
  cloudMode: boolean;
  /** The session's privacy log: what it recorded as sent to the cloud before this question. */
  privacyLog?: readonly PrivacyEntry[];
  /** 'first': right after the interview. 'later': a short report is already on screen. */
  when: 'first' | 'later';
  onSend: () => void;
  onKeep: () => void;
}

/** If a click changed nothing after this long, the buttons come back so the user is never stuck. */
const UNLOCK_MS = 4000;

/**
 * The upload consent: shows the payload, then waits for one of two explicit clicks.
 * Escape and Enter choose nothing.
 */
export function ConfirmDialog({ payload, online, cloudMode, privacyLog, when, onSend, onKeep }: ConfirmDialogProps) {
  const summary = useMemo(() => (payload ? summarisePayload(payload) : null), [payload]);
  const before = useMemo(() => alreadyInCloud(privacyLog ?? []), [privacyLog]);
  const [locked, setLocked] = useState(false);
  // The ref is what guards: two clicks can land before the first re-render, and one consent
  // must never become two uploads.
  const lockedNow = useRef(false);

  useEffect(() => {
    if (!locked) return undefined;
    const id = setTimeout(() => {
      lockedNow.current = false;
      setLocked(false);
    }, UNLOCK_MS);
    return () => clearTimeout(id);
  }, [locked]);

  // aria-disabled instead of disabled: a disabled button would drop keyboard focus out of the dialog.
  const choose = (action: () => void) => {
    if (lockedNow.current) return;
    lockedNow.current = true;
    setLocked(true);
    action();
  };

  return (
    <Dialog labelledBy="rp-confirm-title" describedBy="rp-confirm-desc" className="rp-confirm">
      <h2 id="rp-confirm-title">Send this session to write your report?</h2>
      <p id="rp-confirm-desc">
        The full report is written by Gemini in the cloud. Below is everything that would be sent for it,
        and nothing else. From the same text it also writes the English coaching of your turns. Nothing is sent until you choose. It is text and code, never audio: the app
        does not send your microphone audio.
      </p>
      {/* Not "audio never leaves this device": when the browser's online speech service did the
          captions, the log says so below, and that sentence would be false (CLAUDE.md rule 9). */}

      {payload && summary ? (
        <>
          <ul className="rp-facts">
            <li><b>The problem</b>: “{payload.problem.title}” and its statement</li>
            <li>
              <b>{plural(summary.transcriptLines, 'transcript line')}</b>: {summary.yours} of yours
              and {summary.interviewers} of the interviewer's, as text (no audio)
            </li>
            <li>
              <b>{plural(summary.versions, 'code version')}</b>
              {summary.versions > 0 && <>: {plural(summary.codeLines, 'line')} of code with the hidden-test results</>}
            </li>
            <li>
              <b>The checklist</b> and {plural(summary.hintsUsed, 'hint')} used
              <ul className="checks rp-sentchecks">
                {summary.checklist.map((row) => (
                  <li key={row.item} className={row.state ? 'on' : undefined}>
                    <span className="box" aria-hidden="true">{row.state ? '✓' : ''}</span>
                    {/* One block beside the box, so a long detail wraps under the label, not under the box. */}
                    <span className="rp-sentrow">
                      <span>{row.label}</span>
                      <small>
                        {row.state
                          ? [WHO_MATTERS.has(row.item) ? whoLabel(row.state.by) : null, row.state.detail, mmss(row.state.at)]
                            .filter(Boolean).join(' · ')
                          : 'not covered'}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
            </li>
            <li><b>{plural(summary.tips, 'English tip')}</b> from the coach panel</li>
            <li>{summary.hasSelfAssessment ? <><b>Your self-assessment</b>, as you said it</> : 'No self-assessment (you gave none)'}</li>
            <li>The length of the interview ({mmss(payload.durationSec)}) and its settings ({styleLabel(payload.style)})</li>
          </ul>

          <Disclosure
            className="rp-payloadbox"
            show={`Show the full payload (about ${formatBytes(summary.bytes)} of text)`}
            hide="Hide the full payload"
          >
            {/* Focusable so the keyboard can scroll it. */}
            <pre className="mono rp-payload" tabIndex={0} aria-label="The exact data that would be sent">{summary.json}</pre>
          </Disclosure>
        </>
      ) : (
        <p className="rp-warn" role="alert">
          The preview of the upload is missing, so nothing can be sent. You can still get the on-device report.
        </p>
      )}

      {cloudMode && (
        <p className="muted">
          Without a ready on-device model, what you said during the interview was already processed by
          Gemini in the cloud. This choice is only about the report.
        </p>
      )}
      {/* "Keep my report on this device" cannot take back what the interview itself already sent
          (hybrid interviewer turns, the complexity check, cloud mode): the log says what that was. */}
      {before.length > 0 && (
        <div className="muted rp-before">
          <p>Already sent to the cloud in this session, whatever you choose here:</p>
          <ul>
            {before.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </div>
      )}
      {!online && payload && (
        <p className="rp-warn">You're offline right now, so sending will not work until you reconnect.</p>
      )}

      <p className="muted rp-keephint">
        {when === 'first'
          ? 'If you keep your report on this device, you get a shorter report made by fixed rules, without the written feedback. '
            + 'The English coaching of your turns is then written on this device when the on-device model can.'
          : 'If you keep your report on this device, you keep the short report you already have.'}
      </p>
      <div className="rp-choices">
        {payload && (
          <button type="button" className="btn primary" aria-disabled={locked} onClick={() => choose(onSend)}>
            Send and generate my report
          </button>
        )}
        <button type="button" className="btn" aria-disabled={locked} onClick={() => choose(onKeep)}>
          Keep my report on this device
        </button>
      </div>
    </Dialog>
  );
}
