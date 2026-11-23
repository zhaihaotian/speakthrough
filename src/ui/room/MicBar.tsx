import { useEffect, useRef, useState } from 'react';
import type { FormEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { SessionActions, SessionView } from '@/contracts';
import { micPill, micSwitch } from './format';
import type { MicPermission } from './format';
import type { ZhHold } from './hotkeys';

export interface MicBarProps {
  view: SessionView;
  actions: SessionActions;
  /** Shared with the Ctrl+Shift+Space hotkey, so the key and the button cannot both start it. */
  hold: ZhHold;
  /** What the browser says about the microphone permission, for the hint next to the pill. */
  permission: MicPermission;
  /** The wrap-up has begun: ending again goes straight to the report. */
  wrapUp: boolean;
  /** `clicks` is the click count of the press (2 for the second click of a double-click, 0 from the keyboard). */
  onEnd(clicks: number): void;
}

export function MicBar({ view, actions, hold, permission, wrapUp, onEnd }: MicBarProps) {
  const live = view.status === 'live';
  const pill = micPill(view.mic, view.status, view.speechLocal, permission);
  const micOn = useMicOn(view, permission);
  const [draft, setDraft] = useState('');

  const say = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (text === '' || !live) return;
    actions.say(text);
    setDraft('');
  };

  return (
    <footer className="micbar">
      <span className={`pill ${pill.cls}`.trimEnd()} role="status" title={pill.title}>
        <span className="d" />
        <span className="bars" aria-hidden="true"><i /><i /><i /><i /></span>
        <span>{pill.text}</span>
      </span>
      {/* Always in the DOM (empty when there is nothing to do), so a new hint is announced. */}
      <span className="michint" aria-live="polite" title={pill.hint ?? undefined}>{pill.hint ?? ''}</span>
      <span className="live" aria-live="polite" aria-atomic="true" lang={view.mic === 'zh' ? 'zh' : undefined}>
        {view.liveCaption !== '' && <span className="livetext">“{view.liveCaption}”</span>}
      </span>
      <form className="sayform" onSubmit={say}>
        <label className="sr-only" htmlFor="room-say-input">Type what you want to say, then press Enter</label>
        <input
          id="room-say-input"
          type="text"
          value={draft}
          disabled={!live}
          placeholder="Type instead of speaking"
          autoComplete="off"
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" className="sr-only" disabled={!live} tabIndex={-1}>Send</button>
      </form>
      <ZhButton hold={hold} disabled={!live} pressed={view.mic === 'zh'} />
      <button
        type="button"
        className="askbtn"
        disabled={!live}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        title="Have the interviewer respond to what you just said"
        onClick={() => actions.ask()}
      >
        Ask <kbd>Ctrl+Enter</kbd>
      </button>
      <button
        type="button"
        className={`iconbtn${micOn ? '' : ' off'}`}
        disabled={!live || view.mic === 'unsupported'}
        aria-label={micOn ? 'Microphone on' : 'Microphone off'}
        title={micOn ? 'Turn the microphone off' : 'Turn the microphone on'}
        onClick={() => actions.toggleMic()}
      >
        <span aria-hidden="true">🎙</span> {micOn ? 'On' : 'Off'}
      </button>
      <button
        type="button"
        className={`iconbtn${view.voiceMuted ? ' off' : ''}`}
        disabled={!live}
        aria-label={view.voiceMuted ? 'Interviewer voice off' : 'Interviewer voice on'}
        title={view.voiceMuted ? "Turn the interviewer's voice on" : "Turn the interviewer's voice off (captions only)"}
        onClick={() => actions.setVoiceMuted(!view.voiceMuted)}
      >
        <span aria-hidden="true">{view.voiceMuted ? '🔇' : '🔊'}</span> {view.voiceMuted ? 'Off' : 'On'}
      </button>
      <button
        type="button"
        className="endbtn"
        disabled={!live}
        title={wrapUp ? 'Skip the rest of the wrap-up and go to your report' : 'Stop here and move to the wrap-up'}
        onClick={(e) => onEnd(e.detail)}
      >
        {wrapUp ? 'Skip to report' : 'End interview'}
      </button>
    </footer>
  );
}

/**
 * Whether the microphone switch is on. The view says so only between the interviewer's turns, so
 * the last certain position is remembered (per session) for the turns themselves.
 */
function useMicOn(view: SessionView, permission: MicPermission): boolean {
  const sure = micSwitch(view.mic, permission);
  const [known, setKnown] = useState<{ id: string; on: boolean } | null>(null);
  const remembered = known !== null && known.id === view.id ? known.on : null;
  if (sure !== null && sure !== remembered) setKnown({ id: view.id, on: sure });
  // Nothing known yet (the session opens with the interviewer speaking): the session starts the microphone.
  return sure ?? remembered ?? true;
}

/**
 * Press and hold with the pointer. Keyboard users hold Ctrl+Shift+Space instead: plain Space and
 * Enter stay unbound here on purpose, so this button does nothing on a keyboard "click".
 */
function ZhButton({ hold, disabled, pressed }: { hold: ZhHold; disabled: boolean; pressed: boolean }) {
  const pointerDown = useRef(false);

  const release = () => {
    if (!pointerDown.current) return;
    pointerDown.current = false;
    hold.end();
  };
  const releaseRef = useRef(release);
  useEffect(() => {
    releaseRef.current = release;
  });

  // A disabled button gets no pointer events, so the release would never arrive.
  useEffect(() => {
    if (disabled) releaseRef.current();
  }, [disabled]);

  // The pointer can be let go where no element hears it (another window, a system dialog).
  useEffect(() => {
    const onBlur = () => releaseRef.current();
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      releaseRef.current();
    };
  }, []);

  const press = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled || e.button !== 0 || pointerDown.current) return;
    pointerDown.current = true;
    // Capture, so the release still reaches this button when the pointer has slid off it.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // No capture (older engines): onPointerLeave below ends the hold instead.
    }
    hold.begin();
  };

  const leave = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const el = e.currentTarget;
    const captured = typeof el.hasPointerCapture === 'function' && el.hasPointerCapture(e.pointerId);
    if (!captured) release();
  };

  return (
    <button
      type="button"
      className="zhbtn"
      disabled={disabled}
      aria-pressed={pressed}
      aria-keyshortcuts="Control+Shift+Space"
      title="Hold, say it in Chinese, let go: the English appears in the coach panel. The interviewer does not hear it. Keyboard: hold Ctrl+Shift+Space."
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onPointerLeave={leave}
      onContextMenu={(e) => e.preventDefault()}
    >
      Hold to say it in Chinese <kbd>Ctrl+Shift+Space</kbd>
    </button>
  );
}
