// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LINES_B } from '../fixtures';
import { Transcript } from './Transcript';

afterEach(cleanup);

describe('Transcript: jumping to a line', () => {
  // P1-5: a jump scrolled every scrollable ancestor, so the app frame moved and the app bar went
  // half off the top. Layout is real only in a browser; here we check what the browser is asked.
  it('scrolls only the nearest scroll container, centring the line, and focuses it', () => {
    const line = LINES_B[5]!;
    const calls: { el: Element; arg: unknown }[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element, arg?: unknown) { calls.push({ el: this, arg }); };
    try {
      render(<Transcript lines={LINES_B} open onToggle={() => {}} target={{ id: line.id, n: 1 }} />);
      const target = document.querySelector(`[data-line-id="${line.id}"]`);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.el).toBe(target);
      expect(calls[0]!.arg).toEqual({ block: 'center', container: 'nearest' });
      expect(document.activeElement).toBe(target);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
