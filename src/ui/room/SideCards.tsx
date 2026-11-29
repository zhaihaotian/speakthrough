import { CHECK_HELP, CHECK_ITEMS, CHECK_LABELS } from '@/contracts';
import type { CheckState, Checklist, InterviewerMove, SessionView } from '@/contracts';
import { mmss } from '@/shared/format';
import { Icon } from '@/ui/components/Icon';

/** Hint dots (used / max) and the last hint, so a hint that was hard to hear can be re-read. */
export function HintsCard({ hints }: { hints: SessionView['hints'] }) {
  const max = Math.max(0, hints.max);
  const used = Math.min(Math.max(0, hints.used), max);
  return (
    <section className="card hintcard" aria-labelledby="room-hints-h">
      <h3 id="room-hints-h">Hints</h3>
      <div className="hintdots" role="img" aria-label={`${used} of ${max} hints used`}>
        {Array.from({ length: max }, (_, i) => <i key={i} className={i < used ? 'used' : undefined} />)}
      </div>
      <div className="empty">
        {used === 0
          ? 'None used. If you go quiet for a while, the interviewer checks in first.'
          : `${used} of ${max} used. Each hint lowers the Solve score a little.`}
      </div>
      {hints.lastText !== null && <div className="lasthint"><span className="lbl">Last hint</span>{hints.lastText}</div>}
    </section>
  );
}

export interface ChecklistCardProps {
  checklist: Checklist;
  lastMove: InterviewerMove | null;
  elapsedSec: number;
}

// An item covered in the last few seconds gets the ring, so the demo audience sees what just changed.
const FRESH_SEC = 8;

/**
 * An item is ticked only when the policy recorded a state for it. The detail is a caption for that
 * state and never decides the tick: a note such as 'v1: failed "abba"' without a recorded pass
 * must leave "Passes hidden tests" unticked.
 */
function recorded(state: CheckState | null | undefined): state is CheckState {
  return typeof state === 'object' && state !== null && Number.isFinite(state.at);
}

/** Demo mode only. The caller renders this solely when `view.debug.enabled` is true. */
export function ChecklistCard({ checklist, lastMove, elapsedSec }: ChecklistCardProps) {
  return (
    <section className="card checkcard show" aria-label="Interviewer's checklist, demo only">
      <div className="lock"><Icon name="lock" />Interviewer's checklist · demo only</div>
      <ul className="checks">
        {CHECK_ITEMS.map((item) => {
          const state = checklist[item];
          if (!recorded(state)) {
            return (
              <li key={item} data-item={item} title={CHECK_HELP[item]}>
                <span className="box" /><span className="sr-only">Not covered: </span>{CHECK_LABELS[item]}
              </li>
            );
          }
          const fresh = elapsedSec - state.at >= 0 && elapsedSec - state.at <= FRESH_SEC;
          const caption = [
            state.detail.trim(), state.by === 'candidate' ? 'unprompted' : 'after being asked', mmss(state.at),
          ].filter((part) => part !== '').join(' · ');
          return (
            <li key={item} data-item={item} className={`on${fresh ? ' fresh' : ''}`} title={CHECK_HELP[item]}>
              <span className="box" aria-hidden="true">✓</span><span className="sr-only">Covered: </span>
              {CHECK_LABELS[item]}
              <small>{caption}</small>
            </li>
          );
        })}
      </ul>
      <div className="checkfoot">
        Hints used: {checklist.hintsUsed} · quiet while stuck: {mmss(checklist.stuckSec)}
        {lastMove !== null ? ` · last move: ${lastMove}` : ''}
      </div>
    </section>
  );
}
