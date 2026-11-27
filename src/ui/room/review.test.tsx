// @vitest-environment happy-dom
// Bugs found while reviewing the room as an outsider (wave 2). Each test failed before its fix.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
      ...fixture('thinkingAloud').problem,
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

describe('Ask and the coach box', () => {
  it('Ctrl+Enter in the coach box sends it to the coach, and the interviewer is not asked', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    const coach = screen.getByLabelText('Type Chinese, or ask how to say something') as HTMLInputElement;
    coach.focus();
    fireEvent.change(coach, { target: { value: ' how do you say 滑动窗口 ' } });
    fireEvent.keyDown(coach, { key: 'Enter', ctrlKey: true });
    expect(actions.zhText).toHaveBeenCalledWith('how do you say 滑动窗口');
    expect(actions.ask).not.toHaveBeenCalled();
    expect(coach.value).toBe('');
    // Empty, it is the shortcut as everywhere else.
    fireEvent.keyDown(coach, { key: 'Enter', ctrlKey: true });
    expect(actions.ask).toHaveBeenCalledTimes(1);
    expect(actions.say).not.toHaveBeenCalled();
  });
});

describe('Chinese help with a blocked microphone', () => {
  const CHORD = { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true };
  function zhButton(): HTMLButtonElement {
    return screen.getByRole('button', { name: /Hold to say it in Chinese/ }) as HTMLButtonElement;
  }

  it('cannot be held while the browser blocks the microphone, and says so plainly', async () => {
    const permissions = fakePermissions('denied');
    const { actions } = renderRoom(fixture('micBlocked'), { permissions });
    await settle();
    expect(zhButton().disabled).toBe(true);
    expect(zhButton().title).toBe('Chinese help listens through the microphone, which Chrome blocks for this page.');
    fireEvent.keyDown(document.body, CHORD);
    fireEvent.keyUp(document.body, { key: ' ', code: 'Space' });
    expect(actions.zhBegin).not.toHaveBeenCalled();

    // Allowed in the address bar: it works again.
    act(() => permissions.set('granted'));
    expect(zhButton().disabled).toBe(false);
    fireEvent.keyDown(document.body, CHORD);
    expect(actions.zhBegin).toHaveBeenCalledTimes(1);
  });

  it('stays available while the permission question is open or unknown', async () => {
    for (const state of ['prompt', 'granted'] as const) {
      const { unmount } = renderRoom(fixture('thinkingAloud'), { permissions: fakePermissions(state) });
      await settle();
      expect(zhButton().disabled, state).toBe(false);
      unmount();
    }
    renderRoom(fixture('thinkingAloud'), { permissions: null });
    expect(zhButton().disabled).toBe(false);
  });
});
