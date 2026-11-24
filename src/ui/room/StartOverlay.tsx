import { useEffect, useRef, useState } from 'react';
import type { SessionView } from '@/contracts';
import { errorText, headphonesLine, modelLine, privacyLine } from './format';
import { micStartLine } from './micText';
import type { MicPermission } from './micText';

export interface StartOverlayProps {
  view: SessionView;
  /** What the browser says about the microphone permission, for the "Getting ready…" list. */
  permission: MicPermission;
  /** `actions.start`. Called straight from the click: the microphone and audio need that gesture. */
  onStart(): Promise<void>;
  /** speaker.deviceVoice(); null = not known. */
  deviceVoice?: boolean | null;
}

function pythonLine(runner: SessionView['runner']): string {
  if (runner === 'ready' || runner === 'running') return 'Python is ready';
  if (runner === 'error') return 'Python could not load yet. Run will try again.';
  return 'Loading Python…';
}

/**
 * Shown over the room until the interview is live. One click starts the microphone, the audio and
 * the clock. Leaving is the app bar's job (the overlay does not cover it), so there is one button here.
 */
export function StartOverlay({ view, permission, onStart, deviceVoice = null }: StartOverlayProps) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const start = () => {
    if (starting) return;
    setStarting(true);
    setError(null);
    const settle = (err?: unknown) => {
      if (!mounted.current) return;
      setStarting(false);
      if (err !== undefined) setError(errorText(err));
    };
    try {
      onStart().then(() => settle(), (err: unknown) => settle(err ?? new Error('')));
    } catch (err) {
      settle(err ?? new Error(''));
    }
  };

  const preparing = view.status === 'preparing';
  const length = view.totalSec === null ? 'no time limit' : `${Math.round(view.totalSec / 60)} minutes`;

  return (
    <section className="startoverlay" aria-labelledby="room-start-h">
      <div className="startcard card">
        <h2 id="room-start-h">{preparing ? 'Getting ready…' : 'Ready when you are'}</h2>
        <p className="muted">{view.problem.title} · {length} · Python</p>
        {preparing ? (
          <div role="status">
            <progress aria-label="Getting the interview ready" />
            <ul className="startsteps">
              <li>{micStartLine(view.mic, permission)}</li>
              <li>{pythonLine(view.runner)}</li>
              <li>{modelLine(view.onDevice, view.cloudMode)}</li>
            </ul>
          </div>
        ) : (
          <div className="startacts">
            <button type="button" className="btn primary" autoFocus disabled={starting} onClick={start}>
              {starting ? 'Starting…' : 'Start interview'}
            </button>
          </div>
        )}
        {error !== null && (
          <p className="starterror" role="alert">Could not start: {error}. You can try again.</p>
        )}
        <p className="startnote"><b>Headphones:</b> {headphonesLine(view.headphones)}</p>
        <p className="startnote"><b>Privacy:</b> {privacyLine(view.cloudMode, view.speechLocal, view.interviewer?.mode ?? null, deviceVoice)}</p>
      </div>
    </section>
  );
}
