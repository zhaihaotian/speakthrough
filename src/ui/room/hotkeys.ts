// The room's two global shortcuts. Space and Enter alone are never bound: they belong to typing.
//
//   Ctrl+Enter / Cmd+Enter      Ask the interviewer
//   hold Ctrl+Shift+Space       Chinese help (begin on keydown, end on release or window blur)
//
// The listeners sit on the window in the capture phase and stop the event there, so the shortcut
// behaves the same whether the focus is in the code editor, a text box or nowhere, and the editor
// never sees the key (no blank line from Ctrl+Enter, no space from the hold chord).

import { useEffect, useMemo, useRef } from 'react';

export interface ZhHold {
  /** Starts Chinese help unless it is already held. */
  begin(): void;
  /** Ends it if it is held. Safe to call at any time. */
  end(): void;
  readonly held: boolean;
}

/**
 * One shared "is Chinese help held" flag for the hotkey and the on-screen button, so the two can
 * never start it twice or leave it running after either one lets go.
 */
export function createZhHold(handlers: { zhBegin(): void; zhEnd(): void }): ZhHold {
  let held = false;
  return {
    begin() {
      if (held) return;
      held = true;
      handlers.zhBegin();
    },
    end() {
      if (!held) return;
      held = false;
      handlers.zhEnd();
    },
    get held() {
      return held;
    },
  };
}

type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

function isSpace(e: Pick<KeyboardEvent, 'key' | 'code'>): boolean {
  return e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar';
}

/** Ctrl+Enter or Cmd+Enter, with no other modifier. */
export function isAskKey(e: KeyLike): boolean {
  return e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey;
}

/** Ctrl+Shift+Space, with no other modifier. */
export function isZhChord(e: KeyLike): boolean {
  return isSpace(e) && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;
}

export interface HotkeyHandlers {
  ask(): void;
  hold: ZhHold;
}

/** Installs the shortcuts on `win`. Returns the function that removes them (and ends a held chord). */
export function installHotkeys(win: Window, handlers: HotkeyHandlers): () => void {
  // True from the chord's keydown until one of its three keys is released.
  let chordDown = false;
  // True while the physical Space key that started the chord is still down. If Ctrl goes up first,
  // the auto-repeating Space would otherwise start typing spaces into the editor.
  let spaceDown = false;

  const swallow = (e: KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const release = () => {
    if (!chordDown) return;
    chordDown = false;
    handlers.hold.end();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (isAskKey(e)) {
      swallow(e);
      if (!e.repeat && !e.isComposing) handlers.ask();
      return;
    }
    if (isZhChord(e)) {
      swallow(e);
      spaceDown = true;
      if (!e.repeat && !chordDown) {
        chordDown = true;
        handlers.hold.begin();
      }
      return;
    }
    if (spaceDown && isSpace(e)) swallow(e);
  };

  const onKeyUp = (e: KeyboardEvent) => {
    const space = isSpace(e);
    if (space && spaceDown) {
      spaceDown = false;
      // A focused button would treat this keyup as a click.
      swallow(e);
    }
    if (space || e.key === 'Control' || e.key === 'Shift') release();
  };

  // Alt-Tab away with the keys down: the keyup never arrives here.
  const onBlur = () => {
    spaceDown = false;
    release();
  };

  const onVisibility = () => {
    if (win.document.visibilityState === 'hidden') onBlur();
  };

  win.addEventListener('keydown', onKeyDown, true);
  win.addEventListener('keyup', onKeyUp, true);
  win.addEventListener('blur', onBlur);
  win.document.addEventListener('visibilitychange', onVisibility);

  return () => {
    win.removeEventListener('keydown', onKeyDown, true);
    win.removeEventListener('keyup', onKeyUp, true);
    win.removeEventListener('blur', onBlur);
    win.document.removeEventListener('visibilitychange', onVisibility);
    onBlur();
  };
}

/** A hold object that always calls the latest handlers and stays the same across renders. */
export function useZhHold(zhBegin: () => void, zhEnd: () => void): ZhHold {
  const latest = useRef({ zhBegin, zhEnd });
  useEffect(() => {
    latest.current = { zhBegin, zhEnd };
  }, [zhBegin, zhEnd]);
  const hold = useMemo(
    () => createZhHold({ zhBegin: () => latest.current.zhBegin(), zhEnd: () => latest.current.zhEnd() }),
    [],
  );
  // Leaving the room with the key down must not leave Chinese help running.
  useEffect(() => () => hold.end(), [hold]);
  return hold;
}

/** Binds the shortcuts while `enabled`; turning it off (or unmounting) releases a held chord. */
export function useRoomHotkeys(enabled: boolean, ask: () => void, hold: ZhHold): void {
  const askRef = useRef(ask);
  useEffect(() => {
    askRef.current = ask;
  }, [ask]);
  useEffect(() => {
    if (!enabled) return undefined;
    const uninstall = installHotkeys(window, { ask: () => askRef.current(), hold });
    return () => {
      uninstall();
      // Also covers a hold started on the button when the interview stops being live.
      hold.end();
    };
  }, [enabled, hold]);
}
