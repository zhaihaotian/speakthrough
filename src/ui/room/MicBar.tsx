import { useEffect, useRef, useState } from 'react';
import type { FormEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { SessionActions, SessionView } from '@/contracts';
import { zhStateText } from './format';
import { micPill, micSwitch, micSwitchToRemember } from './micText';
import type { MicPermission, SwitchMemory } from './micText';
import type { ZhHold } from './hotkeys';

export interface MicBarProps {
  view: SessionView;
  actions: SessionActions;
  /** Shared with the Ctrl+Shift+Space hotkey, so the key and the button cannot both start it. */
  hold: ZhHold;
  /** What the browser says about the microphone permission, for the hint next to the pill. */
  permission: MicPermission;
  /** The browser blocks the microphone, so Chinese help cannot listen either. */
  zhBlocked: boolean;
  /** The message box's text, kept by the room so Ask can send it first. */
  draft: string;
  onDraft(text: string): void;
  inputRef: RefObject<HTMLInputElement | null>;
  /** The Ask button: sends a typed message first, then asks. */
  onAsk(): void;
  /** The wrap-up has begun: ending again goes straight to the report. */
  wrapUp: boolean;
  /** `clicks` is the click count of the press (2 for the second click of a double-click, 0 from the keyboard). */
  onEnd(clicks: number): void;
  /** speaker.deviceVoice(); null (the default) = not known. */
  deviceVoice?: boolean | null;
}

/** Private mode on a browser with no device voice speaks nothing (lead decision 2 of wave 4). */
export const TEXT_ONLY_VOICE_TITLE = 'Text only: this browser has no voice on this device, and Private mode uses no online voice.';

export function MicBar({
  view, actions, hold, permission, zhBlocked, draft, onDraft, inputRef, onAsk, wrapUp, onEnd, deviceVoice = null,
}: MicBarProps) {
  const live = view.status === 'live';
  const pill = micPill(view.mic, view.status, view.speechLocal, permission, view.turnOpen ?? false);
  const zh = zhStateText(view.zh);
  // Debug only: the app could not open its own microphone, so nothing is re-heard (see AudioPath).
  const capture = view.debug.enabled && view.audio?.capture === 'recogniserOnly' ? view.audio : null;
  const { on: micOn, usable: micUsable } = useMicSwitch(view, permission);
  // While a turn is open its words already grow in the conversation's bubble; only the Chinese
  // being held (which never becomes a line) is shown here then.
  const caption = view.turnOpen === true && view.mic !== 'zh' ? '' : view.liveCaption;

  const say = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (text === '' || !live) return;
    actions.say(text);
    onDraft('');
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
        {caption !== '' && <span className="livetext">“{caption}”</span>}
      </span>
      <form className="sayform" onSubmit={say}>
        <label className="sr-only" htmlFor="room-say-input">Type what you want to say, then press Enter</label>
        <input
          id="room-say-input"
          ref={inputRef}
          type="text"
          value={draft}
          disabled={!live}
          placeholder="Type instead of speaking"
          title="Enter sends it. Ctrl+Enter sends it and asks the interviewer to respond."
          autoComplete="off"
          onChange={(e) => onDraft(e.target.value)}
        />
        <button type="submit" className="sr-only" disabled={!live} tabIndex={-1}>Send</button>
      </form>
      {capture !== null && (
        <span className="capturehint" title={capture.reason ?? undefined}>
          Debug: recogniser only{capture.reason === null ? '' : ` (${capture.reason})`}
        </span>
      )}
      {/* Downloading never disables the button: the Chinese said meanwhile is kept. */}
      <ZhButton
        hold={hold}
        disabled={!live || zhBlocked}
        blocked={zhBlocked}
        pressed={view.mic === 'zh'}
        stateTitle={zh.title}
      />
      {/* Not live: the percentage changes on every tick. Only a change of state is announced. */}
      <span className={`zhstate ${zh.state}`} title={zh.title ?? undefined}>{zh.text ?? ''}</span>
      <span className="sr-only zhannounce" aria-live="polite">{zhAnnouncement(zh.state)}</span>
      <button
        type="button"
        className="askbtn"
        disabled={!live}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        title="Have the interviewer respond to what you just said, or to what you typed in the box"
        onClick={onAsk}
      >
        Ask <kbd>Ctrl+Enter</kbd>
      </button>
      <button
        type="button"
        className={`iconbtn${micOn ? '' : ' off'}`}
        disabled={!live || !micUsable}
        aria-label={micOn ? 'Microphone on' : 'Microphone off'}
        title={micOn ? 'Turn the microphone off' : 'Turn the microphone on'}
        onClick={() => actions.toggleMic()}
      >
        <span aria-hidden="true">🎙</span> {micOn ? 'On' : 'Off'}
      </button>
      <VoiceToggle view={view} actions={actions} live={live} deviceVoice={deviceVoice} />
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

/** The spoken form of the Chinese help state, without the percentage (the visible text has it). */
function zhAnnouncement(state: ReturnType<typeof zhStateText>['state']): string {
  switch (state) {
    case 'idle':
      return '';
    case 'downloading':
      return 'Chinese help is downloading.';
    case 'ready':
      return 'Chinese help is ready.';
    case 'unavailable':
      return 'Chinese help is unavailable.';
  }
}

/**
 * Whether the microphone switch is on, and whether it can be used. The view says so only between
 * the interviewer's turns, so what it last said is remembered (per session) for the turns themselves.
 */
function useMicSwitch(view: SessionView, permission: MicPermission): { on: boolean; usable: boolean } {
  const sure = micSwitch(view.mic, permission);
  const worth = micSwitchToRemember(view.status, view.mic, permission);
  const [known, setKnown] = useState<{ id: string; memory: SwitchMemory } | null>(null);
  const remembered = known !== null && known.id === view.id ? known.memory : null;
  if (worth !== null && worth !== remembered) setKnown({ id: view.id, memory: worth });
  const memory = worth ?? remembered;
  // Nothing known yet (the session opens with the interviewer speaking): the session starts the microphone.
  return { on: sure ?? (memory === null || memory === 'on'), usable: memory !== 'unavailable' };
}

/**
 * Press and hold with the pointer. Keyboard users hold Ctrl+Shift+Space instead: plain Space and
 * Enter stay unbound here on purpose, so this button does nothing on a keyboard "click".
 */
const ZH_TITLE = 'Hold, say it in Chinese, let go: the English appears in the coach panel. The interviewer does not '
  + 'hear it. Keyboard: hold Ctrl+Shift+Space.';
const ZH_BLOCKED_TITLE = 'Chinese help listens through the microphone, which this site may not use. Type Chinese in '
  + 'the English coach box instead.';

interface ZhButtonProps {
  hold: ZhHold;
  disabled: boolean;
  blocked: boolean;
  pressed: boolean;
  /** v0.3: the readiness sentence (downloading, unavailable…), added to the tooltip; null for nothing. */
  stateTitle: string | null;
}

function ZhButton({ hold, disabled, blocked, pressed, stateTitle }: ZhButtonProps) {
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
      title={blocked ? ZH_BLOCKED_TITLE : stateTitle === null ? ZH_TITLE : `${ZH_TITLE} ${stateTitle}`}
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

/**
 * The interviewer's voice switch. In text-only private mode nothing is ever spoken, so "On" would be
 * false and the switch would change nothing: it shows off and cannot be pressed (wave 5, m4).
 */
function VoiceToggle({ view, actions, live, deviceVoice }: {
  view: SessionView; actions: SessionActions; live: boolean; deviceVoice: boolean | null;
}) {
  // Not in cloud mode: the session then uses the cloud or browser voice even with mode 'private'
  // (session/voice.ts deviceOnly), so the switch must still mute it (wave 5 ui-review m3).
  if (view.interviewer?.mode === 'private' && !view.cloudMode && deviceVoice === false) {
    return (
      <button type="button" className="iconbtn off" disabled aria-label="Interviewer voice off: text only" title={TEXT_ONLY_VOICE_TITLE}>
        {/* "Off", not "Text only": the start overlay already says text only once (wave 4, ui-copy m1). */}
        <span aria-hidden="true">🔇</span> Off
      </button>
    );
  }
  return (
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
  );
}
