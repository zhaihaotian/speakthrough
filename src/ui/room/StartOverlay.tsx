import { useEffect, useRef, useState } from 'react';
import type { SessionView } from '@/contracts';
import { errorText, modelLine, privacyLine } from './format';

export interface StartOverlayProps {
  view: SessionView;
  /** `actions.start`. Called straight from the click: the microphone and audio need that gesture. */
  onStart(): Promise<void>;
}

function pythonLine(runner: SessionView['runner']): string {
  if (runner === 'ready' || runner === 'running') return 'Python is ready';
  if (runner === 'error') return 'Python could not load yet. Run will try again.';
  return 'Loading Python…';
}

function micLine(mic: SessionView['mic']): string {
  if (mic === 'denied') return 'Microphone blocked: you can type your answers instead';
  if (mic === 'unsupported') return 'No speech recognition in this browser: you can type your answers instead';
  if (mic === 'off' || mic === 'muted') return 'Waiting for the microphone…';
  return 'Microphone is on';
}

/**
 * Shown over the room until the interview is live. One click starts the microphone, the audio and
 * the clock. Leaving is the app bar's job (the overlay does not cover it), so there is one button here.
 */
export function StartOverlay({ view, onStart }: StartOverlayProps) {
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
              <li>{micLine(view.mic)}</li>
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
        <p className="startnote">
          <b>Headphones:</b> use them if you can, so the microphone does not pick up the interviewer's voice.
        </p>
        <p className="startnote"><b>Privacy:</b> {privacyLine(view.cloudMode, view.speechLocal)}</p>
      </div>
    </section>
  );
}
