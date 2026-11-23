import './components.css';
import { Spinner } from './Spinner';

export type StatusTone = 'ok' | 'busy' | 'todo' | 'warn' | 'error' | 'info';

const GLYPH: Record<Exclude<StatusTone, 'busy'>, string> = { ok: '✓', todo: '→', warn: '!', error: '×', info: 'i' };

const SPOKEN: Record<StatusTone, string> = {
  ok: 'Ready', busy: 'Working', todo: 'Action available', warn: 'Heads up', error: 'Problem', info: 'Note',
};

/** The state marker at the start of a checklist row. The glyph is decorative; screen readers get the word. */
export function StatusIcon({ tone }: { tone: StatusTone }) {
  return (
    <span className={`status-icon tone-${tone}`}>
      {tone === 'busy' ? <Spinner /> : <span aria-hidden="true">{GLYPH[tone]}</span>}
      <span className="sr-only">{SPOKEN[tone]}: </span>
    </span>
  );
}
