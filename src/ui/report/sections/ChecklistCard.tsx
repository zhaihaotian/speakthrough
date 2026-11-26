import { CHECK_HELP } from '@/contracts';
import type { ChecklistRow } from '@/contracts';
import { WHO_MATTERS, checklistRows, plural, whoLabel } from '../format';
import type { Jump } from '../format';
import { TimeLink } from '../TimeLink';

interface ChecklistCardProps {
  checklist: readonly ChecklistRow[];
  hintsUsed: number;
  onJump: Jump | null;
}

/** The interviewer's seven items: what was covered, when, and whether it took a question to get there. */
export function ChecklistCard({ checklist, hintsUsed, onJump }: ChecklistCardProps) {
  const rows = checklistRows(checklist);
  const judged = rows.filter((r) => r.state && WHO_MATTERS.has(r.item));
  const unprompted = judged.filter((r) => r.state?.by === 'candidate').length;
  const asked = judged.length - unprompted;
  const missing = rows.filter((r) => !r.state).length;

  return (
    <section className="card" aria-labelledby="rp-checklist">
      <h3 id="rp-checklist">Checklist · who covered it</h3>
      <ul className="checks">
        {rows.map((row) => (
          <li key={row.item} className={row.state ? 'on' : undefined} data-item={row.item}>
            <span className="box" aria-hidden="true">{row.state ? '✓' : ''}</span>
            <span>{row.label}</span>
            {/* Wave 12 (U2): what the item means, in one plain sentence. */}
            <small className="rp-help">{CHECK_HELP[row.item]}</small>
            {row.state ? (
              <small>
                {WHO_MATTERS.has(row.item) && (
                  <span className={`rp-who ${row.state.by === 'candidate' ? 'own' : 'asked'}`}>{whoLabel(row.state.by)}</span>
                )}
                {row.state.detail && <span>{row.state.detail}</span>}
                <TimeLink sec={row.state.at} onJump={onJump} />
              </small>
            ) : (
              <small>not covered</small>
            )}
          </li>
        ))}
      </ul>
      <p className="rp-foot">
        {unprompted} unprompted · {asked} after being asked · {missing} not covered · {plural(hintsUsed, 'hint')} used
      </p>
    </section>
  );
}
