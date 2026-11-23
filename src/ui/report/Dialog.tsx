import { useEffect, useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled])', 'select:not([disabled])',
  'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])',
].join(',');

interface DialogProps {
  /** Id of the heading inside `children` that names the dialog. */
  labelledBy: string;
  describedBy?: string;
  /** Called on Escape. Leave it out when Escape must not choose anything for the user. */
  onEscape?: () => void;
  className?: string;
  children: ReactNode;
}

/**
 * A modal dialog: focus moves in when it opens, Tab stays inside, and focus goes back where it
 * was when it closes. Focus starts on the dialog itself, not on a button, so a stray Enter or
 * Space cannot pick an answer.
 */
export function Dialog({ labelledBy, describedBy, onEscape, className, children }: DialogProps) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = box.current;
    if (!node) return undefined;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node.focus({ preventScroll: true });

    // Focus can still leave by a click outside or by script; bring it back.
    const pullBack = (event: FocusEvent) => {
      if (event.target instanceof Node && !node.contains(event.target)) node.focus({ preventScroll: true });
    };
    document.addEventListener('focusin', pullBack);
    return () => {
      document.removeEventListener('focusin', pullBack);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onEscape?.();
      return;
    }
    if (event.key !== 'Tab') return;
    const node = box.current;
    if (!node) return;
    const stops = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === node)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="rp-backdrop">
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={`rp-dialog${className ? ` ${className}` : ''}`}
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  );
}
