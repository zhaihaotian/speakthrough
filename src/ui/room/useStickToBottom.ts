// Auto-scroll for the conversation: follow the newest line, unless the reader scrolled up to
// re-read something. Then leave the position alone and offer a "new messages" button instead.

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

export const STICK_THRESHOLD_PX = 32;

export interface ScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

/** True when the bottom edge is in view, give or take `threshold` pixels. */
export function isNearBottom(m: ScrollMetrics, threshold: number = STICK_THRESHOLD_PX): boolean {
  return m.scrollHeight - m.scrollTop - m.clientHeight <= threshold;
}

export interface StickToBottom<T extends HTMLElement> {
  ref: RefObject<T | null>;
  /** Attach to the scroller's onScroll. */
  onScroll(): void;
  /** New content arrived while the reader was scrolled up. */
  hasNew: boolean;
  jumpToBottom(): void;
}

/**
 * `changeKey` must change whenever the content grows (a new line, a longer last line).
 * The decision to follow uses the position from before the growth, which is why it is tracked on
 * scroll events instead of being measured after the new content is already in.
 */
export function useStickToBottom<T extends HTMLElement>(changeKey: string | number): StickToBottom<T> {
  const ref = useRef<T | null>(null);
  const stuck = useRef(true);
  const first = useRef(true);
  const [hasNew, setHasNew] = useState(false);

  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    stuck.current = isNearBottom(el);
    if (stuck.current) setHasNew(false);
  }, []);

  const jumpToBottom = useCallback(() => {
    const el = ref.current;
    stuck.current = true;
    setHasNew(false);
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (stuck.current) {
      el.scrollTop = el.scrollHeight;
    } else if (!first.current) {
      setHasNew(true);
    }
    first.current = false;
  }, [changeKey]);

  return { ref, onScroll, hasNew, jumpToBottom };
}
