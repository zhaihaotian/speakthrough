import { Fragment, memo } from 'react';
import type { ProblemNotes, PublicProblem } from '@/contracts';
import { Icon } from '@/ui/components/Icon';
import { splitInlineCode } from './format';

function Prose({ text }: { text: string }) {
  return (
    <>
      {splitInlineCode(text).map((piece, i) =>
        piece.code ? <code key={i} className="mono">{piece.text}</code> : <span key={i}>{piece.text}</span>)}
    </>
  );
}

/**
 * One paragraph. A pasted or generated statement often has meaningful single line breaks
 * (a constraints list); HTML would run those lines together.
 */
function Paragraph({ text }: { text: string }) {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  return (
    <p>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          <Prose text={line} />
        </Fragment>
      ))}
    </p>
  );
}

/** The statement and the examples: only what the candidate may see (never topics, they give the approach away). */
export const ProblemCard = memo(function ProblemCard({ problem }: { problem: PublicProblem }) {
  const paragraphs = problem.statement.split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p !== '');
  return (
    <section className="card problem" aria-labelledby="room-problem-h">
      <h3 id="room-problem-h">Problem</h3>
      {paragraphs.map((p, i) => <Paragraph key={i} text={p} />)}
      {problem.examples.length > 0 && (
        <ul className="ex" aria-label="Examples">
          {problem.examples.map((ex, i) => (
            <li key={i}>
              <span className="mono">{ex.input} → {ex.output}</span>
              {ex.explain ? <span className="explain"> · {ex.explain}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
});

const HINT_RUNGS: readonly { level: number; key: keyof ProblemNotes['hints'] }[] = [
  { level: 2, key: 'leading' },
  { level: 3, key: 'narrower' },
  { level: 4, key: 'technique' },
  { level: 5, key: 'keyStep' },
];

/** Demo mode only. The caller renders this solely when `view.debug.enabled` is true. */
export const HiddenNotes = memo(function HiddenNotes({ notes }: { notes: ProblemNotes }) {
  const kinds = new Map<string, number>();
  for (const test of notes.tests) kinds.set(test.kind, (kinds.get(test.kind) ?? 0) + 1);
  const testSummary = Array.from(kinds, ([kind, n]) => `${n} ${kind}`).join(', ');
  return (
    <details className="card notes show" open>
      <summary className="lock"><Icon name="lock" />Interviewer's hidden notes · the candidate can't see this · demo only</summary>
      <ul>
        {notes.constraints.length > 0 && (
          <li><b>Reveals only when asked:</b> {notes.constraints.map((c) => c.fact).join(' · ')}</li>
        )}
        {notes.approaches.length > 0 && (
          <li>
            <b>Approaches:</b>{' '}
            {notes.approaches.map((a) => `${a.name} (${a.tier}, ${a.time} time, ${a.space} space)`).join(' → ')}
          </li>
        )}
        {notes.edgeCases.length > 0 && (
          <li><b>Edge cases:</b> {notes.edgeCases.map((e) => e.label).join(' · ')}</li>
        )}
        <li>
          <b>Hint ladder:</b> 1 · you're on the right track
          {HINT_RUNGS.map(({ level, key }) => ` · ${level} · ${notes.hints[key]}`).join('')}
        </li>
        <li>
          <b>{notes.tests.length} hidden tests</b>{testSummary ? `: ${testSummary}` : ''}
          {notes.largeInputSpoken ? ` (large input: ${notes.largeInputSpoken})` : ''}
        </li>
        {notes.followUps.length > 0 && (
          <li><b>Follow-ups:</b> {notes.followUps.map((f) => f.ask).join(' · ')}</li>
        )}
      </ul>
    </details>
  );
});
