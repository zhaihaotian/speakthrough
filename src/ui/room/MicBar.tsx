import { useEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { SessionView } from '@/contracts';
import { micPill } from './micText';
import type { MicPermission } from './micText';
import type { ZhHold } from './hotkeys';

export interface MicBarProps {
  view: SessionView;
  /** Shared with the Ctrl+Shift+Space hotkey, so the key and the button cannot both start it. */
  hold: ZhHold;
  /** What the browser says about the microphone permission, for the hint next to the pill. */
  permission: MicPermission;
  /** The browser blocks the microphone, so Chinese help cannot listen either. */
  zhBlocked: boolean;
  onAsk(): void;
  /** The wrap-up has begun: ending again goes straight to the report. */
  wrapUp: boolean;
  /** `clicks` is the click count of the press (2 for the second click of a double-click, 0 from the keyboard). */
  onEnd(clicks: number): void;
}

export function MicBar({ view, hold, permission, zhBlocked, onAsk, wrapUp, onEnd }: MicBarProps) {
  const live = view.status === 'live';
  const pill = micPill(view.mic, view.status, permission, view.turnOpen ?? false);
  // While a turn is open its words already grow in the conversation's bubble; only the Chinese
  // being held (which never becomes a line) is shown here then.
  const caption = view.turnOpen === true && view.mic !== 'zh' ? '' : view.liveCaption;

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
        {caption !== '' && <span className="livetext">“{caption}”</span>}
      </span>
      <ZhButton hold={hold} disabled={!live || zhBlocked} blocked={zhBlocked} pressed={view.mic === 'zh'} />
      <button
        type="button"
        className="askbtn"
        disabled={!live || view.askable === false}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        title="Have the interviewer respond to what you just said"
        onClick={onAsk}
      >
        Ask <kbd>Ctrl+Enter</kbd>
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
 * Press and hold with the pointer. Keyboard users hold Ctrl+Shift+Space instead: plain Space and
 * Enter stay unbound here on purpose, so this button does nothing on a keyboard "click".
 */
const ZH_TITLE = 'Hold, say it in Chinese, let go: the English appears in the coach panel. The interviewer does not '
  + 'hear it. Keyboard: hold Ctrl+Shift+Space.';
const ZH_BLOCKED_TITLE = 'Chinese help listens through the microphone, which Chrome blocks for this page.';

interface ZhButtonProps {
  hold: ZhHold;
  disabled: boolean;
  blocked: boolean;
  pressed: boolean;
}

function ZhButton({ hold, disabled, blocked, pressed }: ZhButtonProps) {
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
      title={blocked ? ZH_BLOCKED_TITLE : ZH_TITLE}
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
