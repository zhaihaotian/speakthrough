// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CHECK_HELP, CHECK_ITEMS, CHECK_LABELS } from '@/contracts';
import type { CheckItem, Checklist } from '@/contracts';
import { ChecklistCard, HintsCard } from './SideCards';

afterEach(cleanup);

function renderChecklist(checklist: Checklist, elapsedSec = 600) {
  const { container } = render(<ChecklistCard checklist={checklist} lastMove={null} elapsedSec={elapsedSec} />);
  const row = (item: CheckItem) => {
    const li = container.querySelector(`.checks li[data-item="${item}"]`);
    if (!li) throw new Error(`no row for ${item}`);
    return li;
  };
  const ticked = () => CHECK_ITEMS.filter((item) => row(item).classList.contains('on'));
  return { container, row, ticked };
}

describe('checklist card', () => {
  it('lists every item, unticked, when nothing is covered', () => {
    const { container, ticked } = renderChecklist({ hintsUsed: 0, stuckSec: 0 });
    expect(container.querySelectorAll('.checks li')).toHaveLength(CHECK_ITEMS.length);
    expect(ticked()).toEqual([]);
    expect(container.querySelector('.checks')?.textContent).not.toContain('✓');
  });

  it('ticks exactly the items that have a recorded state', () => {
    const { row, ticked } = renderChecklist({
      hintsUsed: 0,
      stuckSec: 0,
      clarify: { at: 65, by: 'candidate', detail: 'asked about empty input' },
      complexity: { at: 930, by: 'interviewer', detail: 'O(n) time, O(k) space' },
    });
    expect(ticked()).toEqual(['clarify', 'complexity']);
    expect(row('clarify').textContent).toBe(`✓Covered: ${CHECK_LABELS.clarify}asked about empty input · unprompted · 01:05`);
    expect(row('complexity').textContent).toContain('after being asked · 15:30');
    expect(row('hiddenTests').textContent).toBe(`Not covered: ${CHECK_LABELS.hiddenTests}`);
  });

  it('leaves "Passes hidden tests" unticked after a failed attempt, whatever the other details say', () => {
    // What the first real run looked like from the policy's side once it stops recording failures:
    // the failure is only mentioned in another item's caption.
    const { row, ticked } = renderChecklist({
      hintsUsed: 1,
      stuckSec: 90,
      edgeCases: { at: 930, by: 'interviewer', detail: '"abba" · caught by a hidden test · passes hidden tests ✓' },
    });
    expect(ticked()).toEqual(['edgeCases']);
    expect(row('hiddenTests').classList.contains('on')).toBe(false);
    expect(row('hiddenTests').querySelector('.box')?.textContent).toBe('');
  });

  it('does not tick from a detail without a recorded time', () => {
    const broken = { detail: 'v1: failed "abba"' } as unknown as Checklist['hiddenTests'];
    const empty = null as unknown as Checklist['followUp'];
    const { row, ticked } = renderChecklist({ hintsUsed: 0, stuckSec: 0, hiddenTests: broken, followUp: empty, verify: undefined });
    expect(ticked()).toEqual([]);
    expect(row('hiddenTests').textContent).toBe(`Not covered: ${CHECK_LABELS.hiddenTests}`);
    expect(row('hiddenTests').textContent).not.toContain('failed');
  });

  it('ticks hidden tests once the policy records the pass, with its caption', () => {
    const { row } = renderChecklist({
      hintsUsed: 0, stuckSec: 0, hiddenTests: { at: 1050, by: 'candidate', detail: 'v3: 13 / 13' },
    });
    expect(row('hiddenTests').classList.contains('on')).toBe(true);
    expect(row('hiddenTests').textContent).toContain('v3: 13 / 13 · unprompted · 17:30');
  });

  it('shows a state without a detail without a dangling separator', () => {
    const { row } = renderChecklist({ hintsUsed: 0, stuckSec: 0, approach: { at: 160, by: 'candidate', detail: '  ' } });
    expect(row('approach').querySelector('small')?.textContent).toBe('unprompted · 02:40');
  });

  it('rings an item covered in the last few seconds only', () => {
    const checklist: Checklist = { hintsUsed: 0, stuckSec: 0, verify: { at: 100, by: 'candidate', detail: 'traced it' } };
    expect(renderChecklist(checklist, 104).row('verify').classList.contains('fresh')).toBe(true);
    cleanup();
    expect(renderChecklist(checklist, 130).row('verify').classList.contains('fresh')).toBe(false);
  });
});

describe('hints card', () => {
  it('never shows more dots used than there are, or a negative count', () => {
    const { container, rerender } = render(<HintsCard hints={{ used: 9, max: 5, lastText: null }} />);
    expect(container.querySelectorAll('.hintdots i.used')).toHaveLength(5);
    expect(container.textContent).toContain('5 of 5 used');
    rerender(<HintsCard hints={{ used: -1, max: 5, lastText: null }} />);
    expect(container.querySelectorAll('.hintdots i.used')).toHaveLength(0);
    expect(container.textContent).toContain('None used');
  });
});

describe('wave 12, U2: the checklist card says what each item means on hover', () => {
  it('every row, covered or not, has CHECK_HELP as its title', () => {
    const { row } = renderChecklist({
      hintsUsed: 0, stuckSec: 0,
      edgeCases: { at: 300, by: 'candidate', detail: '' },
    });
    for (const item of CHECK_ITEMS) expect(row(item).getAttribute('title')).toBe(CHECK_HELP[item]);
    expect(row('edgeCases').classList.contains('on')).toBe(true);
    expect(row('edgeCases').textContent).toContain('Edge cases named');
  });
});
