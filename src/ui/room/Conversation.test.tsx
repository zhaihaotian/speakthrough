// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TranscriptLine } from '@/contracts';
import { Conversation } from './Conversation';
import { fixture } from './fixtures';
import { STICK_THRESHOLD_PX, isNearBottom } from './useStickToBottom';

afterEach(cleanup);

describe('isNearBottom', () => {
  it('is true at the bottom and within the threshold', () => {
    expect(isNearBottom({ scrollTop: 300, scrollHeight: 500, clientHeight: 200 })).toBe(true);
    expect(isNearBottom({ scrollTop: 300 - STICK_THRESHOLD_PX, scrollHeight: 500, clientHeight: 200 })).toBe(true);
  });

  it('is false once the reader has scrolled up past the threshold', () => {
    expect(isNearBottom({ scrollTop: 300 - STICK_THRESHOLD_PX - 1, scrollHeight: 500, clientHeight: 200 })).toBe(false);
    expect(isNearBottom({ scrollTop: 0, scrollHeight: 500, clientHeight: 200 })).toBe(false);
  });

  it('is true when everything fits without scrolling', () => {
    expect(isNearBottom({ scrollTop: 0, scrollHeight: 120, clientHeight: 200 })).toBe(true);
  });
});

/** happy-dom has no layout, so the test owns the three numbers the hook reads. */
function fakeLayout(el: HTMLElement, clientHeight: number) {
  const state = { scrollTop: 0, scrollHeight: 0 };
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => state.scrollHeight });
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => state.scrollTop,
    set: (v: number) => {
      state.scrollTop = v;
    },
  });
  return state;
}

describe('Conversation auto-scroll', () => {
  const all = fixture('offline').lines;
  const props = { maxHints: 5, live: true, onReplay: vi.fn(), onAsk: vi.fn() };

  function setup(count: number) {
    const view = render(<Conversation lines={all.slice(0, count)} {...props} />);
    const log = screen.getByRole('log');
    const layout = fakeLayout(log, 200);
    const show = (lines: TranscriptLine[], scrollHeight: number) => {
      layout.scrollHeight = scrollHeight;
      view.rerender(<Conversation lines={lines} {...props} />);
    };
    const grow = (n: number, scrollHeight: number) => show(all.slice(0, n), scrollHeight);
    const userScrollsTo = (top: number) => {
      layout.scrollTop = top;
      fireEvent.scroll(log);
    };
    return { layout, grow, show, userScrollsTo };
  }

  it('follows the newest line while the reader is at the bottom', () => {
    const { layout, grow } = setup(2);
    grow(3, 500);
    expect(layout.scrollTop).toBe(500);
    grow(4, 620);
    expect(layout.scrollTop).toBe(620);
    expect(screen.queryByRole('button', { name: /new messages/i })).toBeNull();
  });

  it('stays put when the reader has scrolled up, and offers a way back', () => {
    const { layout, grow, userScrollsTo } = setup(2);
    grow(3, 500);
    userScrollsTo(100);
    grow(4, 620);
    expect(layout.scrollTop).toBe(100);

    fireEvent.click(screen.getByRole('button', { name: /new messages/i }));
    expect(layout.scrollTop).toBe(620);
    expect(screen.queryByRole('button', { name: /new messages/i })).toBeNull();

    grow(5, 700);
    expect(layout.scrollTop).toBe(700);
  });

  it('starts following again once the reader scrolls back to the bottom', () => {
    const { layout, grow, userScrollsTo } = setup(2);
    grow(3, 500);
    userScrollsTo(50);
    grow(4, 620);
    expect(screen.getByRole('button', { name: /new messages/i })).toBeTruthy();

    userScrollsTo(620 - 200 - 10);
    expect(screen.queryByRole('button', { name: /new messages/i })).toBeNull();
    grow(5, 700);
    expect(layout.scrollTop).toBe(700);
  });

  it('follows a last line that changes without a new line being added', () => {
    const { layout, grow, show } = setup(3);
    grow(3, 400);
    const last = all[2];
    if (!last) throw new Error('fixture too short');
    show([...all.slice(0, 2), { ...last, text: `${last.text} And one more thing.` }], 460);
    expect(layout.scrollTop).toBe(460);
  });

  it('announces new lines politely', () => {
    setup(2);
    const log = screen.getByRole('log');
    expect(log.getAttribute('aria-live')).toBe('polite');
  });
});
