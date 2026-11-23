import type { ReactNode } from 'react';
import { StatusIcon } from '@/ui/components/StatusIcon';
import type { StatusTone } from '@/ui/components/StatusIcon';

interface ReadyRowProps {
  tone: StatusTone;
  title: string;
  /** Small tag after the title, e.g. "optional". */
  tag?: string;
  /** The one plain sentence that says where this stands. */
  text: ReactNode;
  /** At most one button. */
  action?: ReactNode;
  /** Progress bars, errors, the cloud-mode consent. */
  children?: ReactNode;
}

/**
 * One line of the "Get ready" checklist. The head and the sentence reserve their height, so a row
 * does not jump when its state arrives.
 */
export function ReadyRow({ tone, title, tag, text, action, children }: ReadyRowProps) {
  return (
    <li className="ready-row">
      <StatusIcon tone={tone} />
      <div className="ready-body">
        <div className="ready-head">
          <span className="ready-title">{title}</span>
          {tag && <span className="badge plain">{tag}</span>}
          <span className="grow" />
          {action}
        </div>
        <p className="ready-text" aria-live="polite">{text}</p>
        {children}
      </div>
    </li>
  );
}
