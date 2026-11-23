import type { ReactNode } from 'react';
import './components.css';

export type NoticeTone = 'info' | 'ok' | 'warn' | 'error' | 'cloud';

/**
 * A short boxed message. Errors are announced at once (`role="alert"`); `live` makes any other
 * tone a polite status update. Leave `live` off for text that is part of the page from the start.
 */
export function Notice({ tone, live, id, children }: { tone: NoticeTone; live?: boolean; id?: string; children: ReactNode }) {
  const role = tone === 'error' ? 'alert' : live ? 'status' : undefined;
  // Prefixed tone classes: the theme has a global `.ok` rule that would otherwise also apply here.
  return <div id={id} className={`notice tone-${tone}`} role={role}>{children}</div>;
}
