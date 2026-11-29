import { useId } from 'react';
import { BusyButton } from '@/ui/components/BusyButton';
import { Notice } from '@/ui/components/Notice';

interface StartBarProps {
  /** Why Start is disabled; null when it can be pressed. */
  blocker: string | null;
  problemTitle: string | null;
  /** The chosen engine's name, for the line next to Start. */
  engineName: string | null;
  starting: boolean;
  error: string | null;
  onStart(): void;
}

/** The bottom bar: what Start still waits for, and the one Start button. */
export function StartBar({ blocker, problemTitle, engineName, starting, error, onStart }: StartBarProps) {
  const statusId = useId();
  return (
    <footer className="setup-start">
      <div className="setup-go">
        <p id={statusId} className="setup-go-status" aria-live="polite">
          {blocker ?? (
            <>
              <span className="muted">Problem: </span>
              <strong>{problemTitle}</strong>
              <span className="muted"> · heard by {engineName}</span>
            </>
          )}
        </p>
        <BusyButton
          className="primary signal setup-go-btn"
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
