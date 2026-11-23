import { useId, useState } from 'react';
import type { ReactNode } from 'react';

interface DisclosureProps {
  /** Button text while closed, e.g. "Show code". */
  show: string;
  /** Button text while open, e.g. "Hide code". */
  hide: string;
  children: ReactNode;
  className?: string;
  /** Controlled mode: pass both to let a parent open it (the transcript opens on a time link). */
  open?: boolean;
  onToggle?: (open: boolean) => void;
}

/** A button that shows or hides a block. The block is not in the DOM while closed. */
export function Disclosure({ show, hide, children, className, open, onToggle }: DisclosureProps) {
  const [own, setOwn] = useState(false);
  const id = useId();
  const isOpen = open ?? own;
  const toggle = () => {
    if (open === undefined) setOwn(!isOpen);
    onToggle?.(!isOpen);
  };
  return (
    <div className={className}>
      <button type="button" className="rp-toggle" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} onClick={toggle}>
        <span aria-hidden="true">{isOpen ? '▾ ' : '▸ '}</span>{isOpen ? hide : show}
      </button>
      {isOpen && <div id={id} className="rp-disclosed">{children}</div>}
    </div>
  );
}
