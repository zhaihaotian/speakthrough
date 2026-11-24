import { useEffect, useState } from 'react';
import type { SessionView } from '@/contracts';
import { capitalise, timeLevel, timerLabel, timerText } from './format';
import { HybridMeter } from './HybridMeter';

export interface AppBarProps {
  view: SessionView;
  onLeave(): void;
}

export function AppBar({ view, onLeave }: AppBarProps) {
  const { problem } = view;
  const title = `${problem.title} · ${capitalise(problem.difficulty)} · Python`;
  const level = timeLevel(view.elapsedSec, view.totalSec);
  return (
    <header className="appbar">
      <div className="logo">Speak<span>through</span></div>
      <h1 className="ptitle" title={title}>{title}</h1>
      <div className="spacer" />
      {/* Cloud mode is also a model that is only not ready yet, so no "has no model" (wave 5, m5). */}
      {view.cloudMode && (
        <span
          className="modetag"
          title="Without a ready on-device model, what you say and type goes to Gemini in the cloud, as you agreed on the setup screen."
        >
          Cloud mode
        </span>
      )}
      <div
        className={`timer mono${level === 'normal' ? '' : ` ${level}`}`}
        role="timer"
        aria-label={timerLabel(view.elapsedSec, view.totalSec)}
      >
        {timerText(view.elapsedSec, view.totalSec)}
      </div>
      <HybridMeter meter={view.meter} privacyLog={view.privacyLog} />
      {/* Before the start there is nothing to lose, so leaving needs no second click. */}
      <LeaveButton key={view.id} confirm={view.status !== 'idle'} onLeave={onLeave} />
    </header>
  );
}

function LeaveButton({ confirm, onLeave }: { confirm: boolean; onLeave(): void }) {
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!asking) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAsking(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [asking]);

  if (!asking) {
    return (
      <button type="button" className="leavebtn" onClick={() => (confirm ? setAsking(true) : onLeave())}>
        Leave
      </button>
    );
  }
  return (
    <span className="leaveask" role="group" aria-label="Leave the interview">
      <span>Leave without a report?</span>
      <button type="button" className="leavebtn danger" onClick={onLeave}>Leave</button>
      <button type="button" className="leavebtn" autoFocus onClick={() => setAsking(false)}>Stay</button>
    </span>
  );
}
