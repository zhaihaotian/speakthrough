// @vitest-environment happy-dom
// Bugs found while reviewing the room as an outsider (wave 2). Each test failed before its fix.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CoachTip, JudgeResult } from '@/contracts';
import { CoachCard } from './CoachCard';
import { judgeAbba } from './fixtureData';
import { fixture } from './fixtures';
import { ProblemCard } from './ProblemCard';
import { fakePermissions, renderRoom } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(cleanup);

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function micButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: /^Microphone (on|off)$/ }) as HTMLButtonElement;
}

describe('microphone on/off button', () => {
  const listening = fixture('thinkingAloud');

  it('keeps saying Off after the user turned the microphone off, while the interviewer speaks or thinks', () => {
    const { show } = renderRoom(listening);
    expect(micButton().getAttribute('aria-label')).toBe('Microphone on');
    show({ ...listening, mic: 'muted' });
    expect(micButton().getAttribute('aria-label')).toBe('Microphone off');

    // The view now only says what the interviewer is doing; the switch has not moved.
    show({ ...listening, mic: 'speaking' });
    expect(micButton().getAttribute('aria-label')).toBe('Microphone off');
    expect(micButton().textContent).toContain('Off');
    show({ ...listening, mic: 'thinking' });
    expect(micButton().getAttribute('aria-label')).toBe('Microphone off');

    show({ ...listening, mic: 'listening' });
    expect(micButton().getAttribute('aria-label')).toBe('Microphone on');
    show({ ...listening, mic: 'speaking' });
    expect(micButton().getAttribute('aria-label')).toBe('Microphone on');
  });

  it('does not say On while the browser has not allowed the microphone', async () => {
    const permissions = fakePermissions('prompt');
    const { show } = renderRoom({ ...listening, mic: 'speaking' }, { permissions });
    await settle();
    expect(micButton().getAttribute('aria-label')).toBe('Microphone off');

    act(() => permissions.set('granted'));
    show({ ...listening, mic: 'listening' });
    expect(micButton().getAttribute('aria-label')).toBe('Microphone on');
  });

  it('starts from On for a session that opens with the interviewer speaking', () => {
    renderRoom({ ...listening, mic: 'speaking' });
    expect(micButton().getAttribute('aria-label')).toBe('Microphone on');
  });

  it('does not carry the switch over to another session', () => {
    const { show } = renderRoom({ ...listening, mic: 'muted' });
    show({ ...listening, id: 'another-session', mic: 'speaking' });
    expect(micButton().getAttribute('aria-label')).toBe('Microphone on');
  });
});

describe('coach tips', () => {
  const base: CoachTip = {
    id: 'tip-1', t: 10, kind: 'tip', said: null, zh: null, better: 'Let me think about this for a moment.', alts: [],
    why: null, source: 'on_device',
  };

  it('a tip with nothing quoted has no empty "You said"', () => {
    const { container } = render(<CoachCard tips={[base]} live onZhText={vi.fn()} />);
    const tip = container.querySelector('.tip');
    expect(tip?.textContent).not.toContain('You said');
    expect(tip?.querySelector('.said')).toBeNull();
    expect(tip?.textContent).toContain('Try');
    expect(tip?.querySelector('.better')?.textContent).toBe('Let me think about this for a moment.');
    // Where it ran is still shown.
    expect(tip?.querySelector('.badge.local')).not.toBeNull();
  });

  it('a tip with a blank quote is treated the same', () => {
    const { container } = render(<CoachCard tips={[{ ...base, said: '   ' }]} live onZhText={vi.fn()} />);
    expect(container.querySelector('.tip')?.textContent).not.toContain('You said');
  });
});

describe('problem statement', () => {
  it('keeps the line breaks of a pasted or generated statement', () => {
    const problem = {
      ...fixture('start').problem,
      statement: 'You are given a list `nums`.\nReturn the largest sum.\n\nConstraints:\n- 1 <= len(nums)\n- values fit in 32 bits',
    };
    const { container } = render(<ProblemCard problem={problem} />);
    const paragraphs = container.querySelectorAll('.problem p');
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]?.querySelectorAll('br')).toHaveLength(1);
    expect(paragraphs[1]?.querySelectorAll('br')).toHaveLength(2);
    expect(paragraphs[0]?.querySelector('code')?.textContent).toBe('nums');
    expect(paragraphs[1]?.textContent).toContain('- 1 <= len(nums)');
  });
});

describe('hidden tests, demo mode', () => {
  function withLarge(patch: Partial<JudgeResult['tests'][number]>): JudgeResult {
    const judge = judgeAbba();
    return { ...judge, tests: judge.tests.map((t) => (t.kind === 'large' ? { ...t, ...patch } : t)) };
  }
  function largeRow(judge: JudgeResult): string {
    const base = fixture('debugOn');
    const { container } = renderRoom({ ...base, debug: { ...base.debug, lastJudge: judge } });
    const rows = Array.from(container.querySelectorAll('.hiddentests .row'));
    return rows.find((r) => r.textContent?.includes('large input'))?.textContent ?? '';
  }

  it('says so when the large input returned the wrong answer', () => {
    expect(largeRow(withLarge({ ok: false, got: '3', expected: '2' }))).toContain('wrong answer ✗');
  });

  it('says so when the large input raised an error', () => {
    expect(largeRow(withLarge({ ok: false, got: null, error: 'RecursionError: maximum recursion depth exceeded' }))).toContain('error ✗');
  });

  it('shows a correct but slow large input as too slow, not as wrong', () => {
    const row = largeRow(withLarge({ ok: true, tooSlow: true, ms: 2310, refMs: 30 }));
    expect(row).toContain('too slow ⏱ 2.31 s (reference 0.03 s)');
    expect(row).not.toContain('wrong answer');
  });
});
