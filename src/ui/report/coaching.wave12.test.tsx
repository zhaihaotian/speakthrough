// @vitest-environment happy-dom
// Wave 12 (U1, U2, U4): the per-turn English coaching, the checklist's plain-language help, and a
// report saved before wave 12 opening as it did.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CHECK_HELP, CHECK_ITEMS } from '@/contracts';
import type { CoachedTurn, Report, TranscriptLine } from '@/contracts';
import { CLOUD_REPORT_B, LINES_B, LOCAL_REPORT_A, LINES_A } from './fixtures';
import { reportToMarkdown } from './markdown';
import { ReportView } from './ReportView';
import { Provide, fakeServices, fakeSpeaker } from './testing';

afterEach(cleanup);

function show(report: Report, lines: TranscriptLine[] = LINES_B) {
  const { services } = fakeServices({ speaker: fakeSpeaker().speaker });
  return render(<Provide services={services}><ReportView report={report} lines={lines} /></Provide>);
}

const card = (title: string | RegExp) => screen.getByRole('region', { name: title });
const headings = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
const coachRows = () => Array.from(card(/Say it better/).querySelectorAll('.rp-coachrow'));

/** Short generic turns: never a real candidate sentence. */
function turns(n: number): CoachedTurn[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `t${i + 1}`,
    said: `said number ${i + 1}`,
    meant: `meant number ${i + 1}`,
    better: `better number ${i + 1}`,
    why: i % 2 === 0 ? `reason ${i + 1}` : null,
    atSec: 60 + i * 30,
  }));
}

const coached = (n: number, source: Report['coachingSource'] = 'cloud'): Report =>
  ({ ...CLOUD_REPORT_B, turnCoaching: turns(n), coachingSource: source });

describe('wave 12, U1: "Say it better" per turn', () => {
  it('shows each turn with its time link, what was said, what was meant, the better wording and the reason', () => {
    show(coached(3));
    const rows = coachRows();
    expect(rows).toHaveLength(3);
    const first = within(rows[0] as HTMLElement);
    expect(first.getByText('You said')).toBeTruthy();
    expect(first.getByText('said number 1')).toBeTruthy();
    expect(first.getByText('You meant')).toBeTruthy();
    expect(first.getByText('meant number 1')).toBeTruthy();
    expect(first.getByText('Better')).toBeTruthy();
    expect(first.getByText('better number 1')).toBeTruthy();
    expect(first.getByText('reason 1')).toBeTruthy();
    expect(first.getByRole('button', { name: 'Show 01:00 in the transcript' })).toBeTruthy();
    // No reason: no empty reason line.
    expect((rows[1] as HTMLElement).querySelector('.rp-why')).toBeNull();
    // The old list is replaced, not shown beside it.
    expect(screen.queryByText('because we scan the string once')).toBeNull();
  });

  it('the time link opens the transcript at that moment', () => {
    show(coached(1));
    fireEvent.click(screen.getByRole('button', { name: 'Show 01:00 in the transcript' }));
    expect(within(card(/Full transcript/)).getAllByRole('listitem').length).toBe(LINES_B.length);
  });

  it('opens the first eight rows and keeps the rest behind "Show all N"', () => {
    show(coached(11));
    expect(coachRows()).toHaveLength(8);
    const more = within(card(/Say it better/)).getByRole('button', { name: /Show all 11/ });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(coachRows()).toHaveLength(11);
    expect(screen.getByText('better number 11')).toBeTruthy();
    const fewer = within(card(/Say it better/)).getByRole('button', { name: /Show fewer/ });
    expect(fewer.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(fewer);
    expect(coachRows()).toHaveLength(8);
  });

  it('has no "Show all" control with eight rows or fewer', () => {
    show(coached(8));
    expect(coachRows()).toHaveLength(8);
    expect(within(card(/Say it better/)).queryByRole('button', { name: /Show all/ })).toBeNull();
  });

  it('says who wrote it, and nothing when that is not known', () => {
    show(coached(2, 'cloud'));
    expect(within(card(/Say it better/)).getByText('Written by Gemini in the cloud')).toBeTruthy();
    cleanup();
    show(coached(2, 'on_device'));
    expect(within(card(/Say it better/)).getByText('Written by Gemini Nano on this device')).toBeTruthy();
    cleanup();
    show(coached(2, null));
    expect(within(card(/Say it better/)).queryByText(/Written by/)).toBeNull();
  });

  it('keeps the "not scored" note in the title', () => {
    show(coached(2));
    expect(card(/Say it better/).querySelector('h3')?.textContent).toBe('Say it better · English coaching (not scored)');
  });

  it('an empty list says whether nothing needed changing or the coaching could not be written', () => {
    show({ ...CLOUD_REPORT_B, turnCoaching: [], coachingSource: 'cloud' });
    expect(within(card(/Say it better/)).getByText('Nothing you said needed a better wording.')).toBeTruthy();
    expect(coachRows()).toHaveLength(0);
    cleanup();
    show({ ...CLOUD_REPORT_B, turnCoaching: [], coachingSource: null });
    expect(within(card(/Say it better/)).getByText('The English coaching could not be written for this session.')).toBeTruthy();
    expect(within(card(/Say it better/)).queryByText(/Written by/)).toBeNull();
  });

  it('shows the coaching in a short on-device report too, without claiming coaching is missing', () => {
    show({ ...LOCAL_REPORT_A, turnCoaching: turns(2), coachingSource: 'on_device' }, LINES_A);
    expect(coachRows()).toHaveLength(2);
    expect(screen.queryByText(/The written coaching of the full report is not included/)).toBeNull();
    expect(screen.getByText(/The written feedback of the full report is not included/)).toBeTruthy();
  });

  it('retitles the walkthrough and puts it after the coaching', () => {
    show(coached(2));
    const list = headings();
    const coaching = list.indexOf('Say it better · English coaching (not scored)');
    const fluent = list.indexOf('A model explanation of the solution');
    expect(coaching).toBeGreaterThanOrEqual(0);
    expect(fluent).toBe(coaching + 1);
    expect(screen.queryByText('How a fluent speaker would explain it')).toBeNull();
  });

  it('Copy as Markdown has every coached turn (none folded), the writer and the new walkthrough title', () => {
    const md = reportToMarkdown(coached(11, 'on_device'), LINES_B);
    expect(md).toContain('## Say it better · English coaching (not scored)\n\nWritten by Gemini Nano on this device.\n');
    expect(md).toContain('- `01:00` You said: “said number 1” · You meant: “meant number 1” → Better: “better number 1” (reason 1)');
    expect(md).toContain('- `06:00` You said: “said number 11” · You meant: “meant number 11” → Better: “better number 11” (reason 11)');
    expect(md).toContain('- `01:30` You said: “said number 2” · You meant: “meant number 2” → Better: “better number 2”\n');
    expect(md).not.toContain('because we scan the string once');
    const sections = md.split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3));
    expect(sections.indexOf('A model explanation of the solution')).toBe(sections.indexOf('Say it better · English coaching (not scored)') + 1);
  });

  it('Copy as Markdown says the same sentence as the screen for an empty list', () => {
    expect(reportToMarkdown({ ...CLOUD_REPORT_B, turnCoaching: [], coachingSource: 'cloud' }, LINES_B))
      .toContain('## Say it better · English coaching (not scored)\n\nWritten by Gemini in the cloud.\n\nNothing you said needed a better wording.');
    const failed = reportToMarkdown({ ...CLOUD_REPORT_B, turnCoaching: [], coachingSource: null }, LINES_B);
    expect(failed).toContain('## Say it better · English coaching (not scored)\n\nThe English coaching could not be written for this session.');
    expect(failed).not.toContain('Written by');
  });
});

describe('wave 12, U4: a report saved before wave 12 opens unchanged', () => {
  it('without turnCoaching (as stored, through JSON) the old list, title and Markdown stay as they were', () => {
    const stored = JSON.parse(JSON.stringify(CLOUD_REPORT_B)) as Report;
    expect('turnCoaching' in stored).toBe(false);
    expect('coachingSource' in stored).toBe(false);
    show(stored);
    const coaching = card(/Say it better/);
    expect(coaching.querySelectorAll('.sayrow')).toHaveLength(CLOUD_REPORT_B.sayItBetter.length);
    expect(coaching.querySelectorAll('.rp-coachrow')).toHaveLength(0);
    expect(within(coaching).getByText('because we only go one time')).toBeTruthy();
    expect(within(coaching).getByText('because we scan the string once')).toBeTruthy();
    expect(within(coaching).queryByText(/You meant|Written by|Show all/)).toBeNull();
    const md = reportToMarkdown(stored, LINES_B);
    expect(md).toContain('- You said: “because we only go one time” → Better: “because we scan the string once” (more natural)');
    expect(md).not.toContain('You meant');
  });
});

describe('wave 12, U2: the checklist says what each item means', () => {
  it('every row of the report shows CHECK_HELP under its label', () => {
    show(CLOUD_REPORT_B);
    const checklist = card(/Checklist/);
    for (const item of CHECK_ITEMS) {
      const row = checklist.querySelector(`li[data-item="${item}"]`) as HTMLElement;
      expect(row.querySelector('.rp-help')?.textContent).toBe(CHECK_HELP[item]);
    }
    expect(within(checklist).getByText('Edge cases named')).toBeTruthy();
  });
});
