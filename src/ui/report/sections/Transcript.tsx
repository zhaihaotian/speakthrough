import { useEffect, useId } from 'react';
import type { TranscriptLine } from '@/contracts';
import { mmss } from '@/shared/format';
import { SourceBadge } from '@/ui/components/SourceBadge';
import { Disclosure } from '../Disclosure';
import { plural } from '../format';

export interface JumpTarget {
  /** TranscriptLine.id to show. */
  id: string;
  /** Bumped on every jump, so jumping to the same line twice scrolls twice. */
  n: number;
}

/** `container` (Chrome 140+) is not in TypeScript's DOM types yet. */
type NearestScroll = ScrollIntoViewOptions & { container: 'nearest' };

interface TranscriptProps {
  lines: readonly TranscriptLine[];
  open: boolean;
  onToggle: (open: boolean) => void;
  target: JumpTarget | null;
}

function Line({ line, domId, hit }: { line: TranscriptLine; domId: string; hit: boolean }) {
  const base = line.who === 'system' ? 'line sys' : line.who === 'you' ? 'line you' : 'line ivw';
  const cls = `${base}${hit ? ' rp-hit' : ''}`;
  const stamp = <span className="mono rp-stamp">{mmss(line.t)}</span>;
  const current = hit ? 'true' : undefined;
  if (line.who === 'system') {
    return <li id={domId} className={cls} tabIndex={-1} data-line-id={line.id} aria-current={current}>{stamp} {line.text}</li>;
  }
  return (
    <li id={domId} className={cls} tabIndex={-1} data-line-id={line.id} aria-current={current}>
      <div className="who">
        {stamp}
        <span>{line.who === 'you' ? 'You' : 'Interviewer'}</span>
        {line.tag && <span className="tag">{line.tag}</span>}
        {line.typed && <span className="tag">typed</span>}
        {line.who === 'interviewer' && <SourceBadge source={line.source} latencyMs={line.latencyMs} label />}
        {line.hintLevel !== null && <span className="tag">Hint {line.hintLevel}</span>}
      </div>
      {line.text}
    </li>
  );
}

/** The whole conversation with time stamps and tags. Closed until asked for, or until a time link opens it. */
export function Transcript({ lines, open, onToggle, target }: TranscriptProps) {
  const prefix = useId();
  const domId = (lineId: string) => `${prefix}line-${lineId}`;
  const targetId = target ? `${prefix}line-${target.id}` : null;
  const targetN = target?.n ?? 0;

  useEffect(() => {
    if (!open || targetId === null) return;
    const el = document.getElementById(targetId);
    if (!el) return;
    // Only the report's own scroller moves: by default every scrollable ancestor (the app frame,
    // the page) would be scrolled too, sliding the app bar out of view.
    const nearest: NearestScroll = { block: 'center', container: 'nearest' };
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView(nearest);
    // Focus follows the jump so the keyboard and screen readers continue from that line.
    el.focus({ preventScroll: true });
  }, [open, targetId, targetN]);

  return (
    <section className="card rp-transcript" aria-labelledby="rp-transcript">
      <h3 id="rp-transcript">Full transcript · {plural(lines.length, 'line')}</h3>
      {lines.length === 0 ? (
        <p className="rp-empty">No transcript was saved for this session.</p>
      ) : (
        <Disclosure show="Show the transcript" hide="Hide the transcript" open={open} onToggle={onToggle}>
          <ol className="rp-lines">
            {lines.map((line) => (
              <Line key={line.id} line={line} domId={domId(line.id)} hit={target?.id === line.id} />
            ))}
          </ol>
        </Disclosure>
      )}
    </section>
  );
}
