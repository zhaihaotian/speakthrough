import { useEffect, useState } from 'react';
import type { SessionView, SpeechEngine } from '@/contracts';
import { capitalise, timeLevel, timerLabel, timerText } from './format';
import { HybridMeter } from './HybridMeter';

export interface AppBarProps {
  view: SessionView;
  speechEngine: SpeechEngine | null;
  onLeave(): void;
}

export function AppBar({ view, speechEngine, onLeave }: AppBarProps) {
  const { problem } = view;
  const title = `${problem.title} · ${capitalise(problem.difficulty)} · Python`;
  const level = timeLevel(view.elapsedSec, view.totalSec);
  return (
    <header className="appbar">
      <div className="logo">Speak<span>through</span></div>
      <h1 className="ptitle" title={title}>{title}</h1>
      <div className="spacer" />
      <div
        className={`timer mono${level === 'normal' ? '' : ` ${level}`}`}
        role="timer"
        aria-label={timerLabel(view.elapsedSec, view.totalSec)}
      >
        {timerText(view.elapsedSec, view.totalSec)}
      </div>
      <HybridMeter meter={view.meter} calls={view.privacyLog} speechEngine={speechEngine} />
      <LeaveButton key={view.id} onLeave={onLeave} />
    </header>
  );
}

function LeaveButton({ onLeave }: { onLeave(): void }) {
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
      <button type="button" className="leavebtn" onClick={() => setAsking(true)}>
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
