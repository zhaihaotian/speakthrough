// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EMPTY_METER } from '@/contracts';
import type { PrivacyEntry } from '@/contracts';
import { HybridMeter } from './HybridMeter';

afterEach(cleanup);

const hearing = (t: number): PrivacyEntry => ({ t, where: 'device', what: 'Hearing' });

function rows(calls: PrivacyEntry[]): (string | null)[] {
  render(<HybridMeter meter={EMPTY_METER} calls={calls} speechEngine="nano" />);
  fireEvent.click(screen.getByRole('button', { name: /AI calls so far/ }));
  const panel = screen.getByRole('dialog', { name: 'Where the AI ran' });
  return Array.from(panel.querySelectorAll('.aipanel-log li')).map((li) => li.textContent);
}

describe('Hybrid meter: calls this session', () => {
  it('shows a run of the same call as one row with its count, newest first, at the time of its latest call', () => {
    const calls = [
      hearing(3), hearing(4), hearing(5),
      { t: 6, where: 'device', what: 'Clean up your words' },
      { t: 7, where: 'cloud', what: 'Interviewer turn' },
      hearing(9), hearing(10),
      { t: 11, where: 'cloud', what: 'Interviewer turn (no answer)' },
      { t: 12, where: 'cloud', what: 'Interviewer turn' },
    ] satisfies PrivacyEntry[];
    expect(rows(calls)).toEqual([
      '00:12☁ cloudInterviewer turn',
      '00:11☁ cloudInterviewer turn (no answer)',
      '00:10⚡ on deviceHearing ×2',
      '00:07☁ cloudInterviewer turn',
      '00:06⚡ on deviceClean up your words',
      '00:05⚡ on deviceHearing ×3',
    ]);
  });

  it('keeps calls that ran in different places apart', () => {
    expect(rows([hearing(1), { t: 2, where: 'cloud', what: 'Hearing' }])).toEqual([
      '00:02☁ cloudHearing',
      '00:01⚡ on deviceHearing',
    ]);
  });
});
