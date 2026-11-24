import { useId } from 'react';
import { BusyButton } from '@/ui/components/BusyButton';
import { Notice } from '@/ui/components/Notice';
import type { PrivacySummary } from './privacy';

interface StartBarProps {
  privacy: PrivacySummary;
  /** Why Start is disabled; null when it can be pressed. */
  blocker: string | null;
  problemTitle: string | null;
  demoMode: boolean;
  starting: boolean;
  error: string | null;
  onStart(): void;
}

const MODE_BADGE: Record<PrivacySummary['mode'], string> = {
  private: 'badge local', hybrid: 'badge cloud', cloud: 'badge cloud', checking: 'badge plain', unchosen: 'badge plain', blocked: 'badge plain',
};

/** The bottom bar: where your words go in this mode, and the one primary button. */
export function StartBar({ privacy, blocker, problemTitle, demoMode, starting, error, onStart }: StartBarProps) {
  const statusId = useId();
  return (
    <footer className="setup-start">
      <section className="setup-privacy" aria-label="Privacy in this mode" aria-live="polite">
        {/* Words, not the ⚡/☁ glyphs: those mark where an AI call actually ran, and none has run yet. */}
        <span className={MODE_BADGE[privacy.mode]}>{privacy.label}</span>
        <p>{privacy.lines.join(' ')}</p>
      </section>
      <div className="setup-go">
        <p id={statusId} className="setup-go-status" aria-live="polite">
          {blocker ?? (
            <>
              <span className="muted">Problem: </span>
              <strong>{problemTitle}</strong>
              {demoMode && <span className="badge plain">demo mode on</span>}
            </>
          )}
        </p>
        <BusyButton
          className="primary setup-go-btn"
          busy={starting}
          busyLabel="Starting…"
          disabled={blocker !== null}
          aria-describedby={statusId}
          onClick={onStart}
        >
          Start interview
        </BusyButton>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </footer>
  );
}
