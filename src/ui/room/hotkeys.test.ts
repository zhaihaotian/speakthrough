// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createZhHold, installHotkeys, isAskKey, isZhChord } from './hotkeys';

type KeyInit = KeyboardEventInit & { key: string };

function press(type: 'keydown' | 'keyup', init: KeyInit, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

const CHORD: KeyInit = { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true };

describe('room hotkeys', () => {
  let ask: ReturnType<typeof vi.fn<() => void>>;
  let zhBegin: ReturnType<typeof vi.fn<() => void>>;
  let zhEnd: ReturnType<typeof vi.fn<() => void>>;
  let uninstall: () => void;

  beforeEach(() => {
    ask = vi.fn<() => void>();
    zhBegin = vi.fn<() => void>();
    zhEnd = vi.fn<() => void>();
    uninstall = installHotkeys(window, { ask, hold: createZhHold({ zhBegin, zhEnd }) });
  });

  afterEach(() => {
    uninstall();
    document.body.innerHTML = '';
  });

  describe('Ask', () => {
    it('fires on Ctrl+Enter and on Cmd+Enter', () => {
      press('keydown', { key: 'Enter', ctrlKey: true });
      press('keydown', { key: 'Enter', metaKey: true });
      expect(ask).toHaveBeenCalledTimes(2);
    });

    it('works from inside a text field and keeps the key from reaching it', () => {
      const input = document.createElement('input');
      document.body.append(input);
      const seen = vi.fn();
      input.addEventListener('keydown', seen);
      const event = press('keydown', { key: 'Enter', ctrlKey: true }, input);
      expect(ask).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(true);
      expect(seen).not.toHaveBeenCalled();
    });

    it('does not repeat while the keys are held down', () => {
      press('keydown', { key: 'Enter', ctrlKey: true });
      press('keydown', { key: 'Enter', ctrlKey: true, repeat: true });
      press('keydown', { key: 'Enter', ctrlKey: true, repeat: true });
      expect(ask).toHaveBeenCalledTimes(1);
    });

    it('leaves plain Enter and plain Space alone', () => {
      const input = document.createElement('input');
      document.body.append(input);
      const seen = vi.fn();
      input.addEventListener('keydown', seen);
      const enter = press('keydown', { key: 'Enter' }, input);
      const space = press('keydown', { key: ' ', code: 'Space' }, input);
      expect(ask).not.toHaveBeenCalled();
      expect(zhBegin).not.toHaveBeenCalled();
      expect(enter.defaultPrevented).toBe(false);
      expect(space.defaultPrevented).toBe(false);
      expect(seen).toHaveBeenCalledTimes(2);
    });

    it('ignores other Enter chords', () => {
      press('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true });
      press('keydown', { key: 'Enter', altKey: true, ctrlKey: true });
      press('keydown', { key: 'Enter', shiftKey: true });
      expect(ask).not.toHaveBeenCalled();
      expect(isAskKey({ key: 'Enter', code: 'Enter', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false })).toBe(true);
    });
  });

  describe('hold Ctrl+Shift+Space', () => {
    it('begins on keydown and ends when Space is released', () => {
      press('keydown', CHORD);
      expect(zhBegin).toHaveBeenCalledTimes(1);
      expect(zhEnd).not.toHaveBeenCalled();
      press('keyup', { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true });
      expect(zhEnd).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['Control', { key: 'Control', code: 'ControlLeft', shiftKey: true }],
      ['Shift', { key: 'Shift', code: 'ShiftLeft', ctrlKey: true }],
    ] as const)('ends when %s is released first', (_name, init) => {
      press('keydown', CHORD);
      press('keyup', init);
      expect(zhEnd).toHaveBeenCalledTimes(1);
      // The remaining keys coming up must not end it a second time.
      press('keyup', { key: ' ', code: 'Space' });
      press('keyup', { key: 'Shift' });
      press('keyup', { key: 'Control' });
      expect(zhEnd).toHaveBeenCalledTimes(1);
    });

    it('ignores auto-repeat while held', () => {
      press('keydown', CHORD);
      for (let i = 0; i < 5; i += 1) press('keydown', { ...CHORD, repeat: true });
      expect(zhBegin).toHaveBeenCalledTimes(1);
      expect(zhEnd).not.toHaveBeenCalled();
    });

    it('ends when the window loses focus, and only once', () => {
      press('keydown', CHORD);
      window.dispatchEvent(new Event('blur'));
      expect(zhEnd).toHaveBeenCalledTimes(1);
      press('keyup', { key: ' ', code: 'Space' });
      expect(zhEnd).toHaveBeenCalledTimes(1);
    });

    it('never lets the space through, not even on repeats or after Ctrl comes up first', () => {
      const field = document.createElement('textarea');
      document.body.append(field);
      const seen = vi.fn();
      field.addEventListener('keydown', seen);

      const first = press('keydown', CHORD, field);
      const repeat = press('keydown', { ...CHORD, repeat: true }, field);
      press('keyup', { key: 'Control', code: 'ControlLeft', shiftKey: true }, field);
      // Space is still physically down and now repeats as a bare Space.
      const bare = press('keydown', { key: ' ', code: 'Space', repeat: true }, field);
      const up = press('keyup', { key: ' ', code: 'Space' }, field);

      expect(first.defaultPrevented).toBe(true);
      expect(repeat.defaultPrevented).toBe(true);
      expect(bare.defaultPrevented).toBe(true);
      expect(up.defaultPrevented).toBe(true);
      expect(seen).not.toHaveBeenCalled();

      // Once Space has come up, typing a space works again.
      const later = press('keydown', { key: ' ', code: 'Space' }, field);
      expect(later.defaultPrevented).toBe(false);
      expect(seen).toHaveBeenCalledTimes(1);
    });

    it('needs exactly Ctrl+Shift', () => {
      press('keydown', { key: ' ', code: 'Space', ctrlKey: true });
      press('keydown', { key: ' ', code: 'Space', shiftKey: true });
      press('keydown', { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true, altKey: true });
      expect(zhBegin).not.toHaveBeenCalled();
      expect(isZhChord({ key: ' ', code: 'Space', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false })).toBe(true);
    });

    it('can be held again after a release', () => {
      press('keydown', CHORD);
      press('keyup', { key: ' ', code: 'Space' });
      press('keydown', CHORD);
      press('keyup', { key: 'Shift' });
      expect(zhBegin).toHaveBeenCalledTimes(2);
      expect(zhEnd).toHaveBeenCalledTimes(2);
    });
  });

  describe('uninstall', () => {
    it('removes the listeners', () => {
      uninstall();
      press('keydown', { key: 'Enter', ctrlKey: true });
      press('keydown', CHORD);
      expect(ask).not.toHaveBeenCalled();
      expect(zhBegin).not.toHaveBeenCalled();
    });

    it('ends a chord that is still held', () => {
      press('keydown', CHORD);
      uninstall();
      expect(zhEnd).toHaveBeenCalledTimes(1);
    });
  });
});

describe('createZhHold', () => {
  it('begins once and ends once, whoever asks', () => {
    const zhBegin = vi.fn<() => void>();
    const zhEnd = vi.fn<() => void>();
    const hold = createZhHold({ zhBegin, zhEnd });
    hold.end();
    expect(zhEnd).not.toHaveBeenCalled();
    hold.begin();
    hold.begin();
    expect(hold.held).toBe(true);
    hold.end();
    hold.end();
    expect(hold.held).toBe(false);
    expect(zhBegin).toHaveBeenCalledTimes(1);
    expect(zhEnd).toHaveBeenCalledTimes(1);
  });
});
