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

  it('reads On through the opening line of a real start: idle and preparing say nothing about the switch', async () => {
    // The store opens at idle with mic 'off'; the session may go from 'preparing' straight to the
    // opening line without a render in between that says 'listening'.
    const permissions = fakePermissions('granted');
    const { show } = renderRoom({ ...listening, status: 'idle', mic: 'off' }, { permissions });
    await settle();
    show({ ...listening, status: 'preparing', mic: 'off' });
    show({ ...listening, mic: 'speaking' });
    expect(micButton().getAttribute('aria-label')).toBe('Microphone on');
  });

  it('reads On once the browser allows the microphone during the interviewer\'s turn', async () => {
    const permissions = fakePermissions('prompt');
    const { show } = renderRoom({ ...listening, mic: 'off' }, { permissions });
    await settle();
    expect(micButton().getAttribute('aria-label')).toBe('Microphone off');
    show({ ...listening, mic: 'speaking' });
    // Allowed while the interviewer talks: the speech module starts listening by itself.
    act(() => permissions.set('granted'));
    expect(micButton().getAttribute('aria-label')).toBe('Microphone on');
  });

  it('still reads Off through the interviewer\'s turn when the allowed microphone had stopped', async () => {
    const permissions = fakePermissions('granted');
    const { show } = renderRoom({ ...listening, mic: 'off' }, { permissions });
    await settle();
    show({ ...listening, mic: 'thinking' });
    expect(micButton().getAttribute('aria-label')).toBe('Microphone off');
  });

  it('stays off and unusable through the interviewer\'s turn in a browser without speech recognition', () => {
    const { show } = renderRoom({ ...listening, mic: 'unsupported' });
    expect(micButton().disabled).toBe(true);
    show({ ...listening, mic: 'speaking' });
    expect(micButton().getAttribute('aria-label')).toBe('Microphone off');
    expect(micButton().disabled).toBe(true);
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

describe('Ask after typing a message', () => {
  function sayBox(): HTMLInputElement {
    return screen.getByLabelText('Type what you want to say, then press Enter') as HTMLInputElement;
  }

  it('Ctrl+Enter in the message box sends what was typed, then asks about it', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    const input = sayBox();
    input.focus();
    fireEvent.change(input, { target: { value: '  should i return the substring or only the length ' } });
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    expect(actions.say).toHaveBeenCalledWith('should i return the substring or only the length');
    expect(actions.ask).toHaveBeenCalledTimes(1);
    expect(actions.ask.mock.calls[0]).toEqual([]);
    // The line must exist before the ask, or the interviewer answers the line before it.
    expect(actions.say.mock.invocationCallOrder[0]).toBeLessThan(actions.ask.mock.invocationCallOrder[0] ?? 0);
    expect(input.value).toBe('');
  });

  it('the Ask button sends a typed message first too', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.change(sayBox(), { target: { value: 'does the string only have lowercase letters' } });
    fireEvent.click(screen.getByRole('button', { name: /^Ask Ctrl\+Enter$/ }));
    expect(actions.say).toHaveBeenCalledWith('does the string only have lowercase letters');
    expect(actions.ask).toHaveBeenCalledTimes(1);
    expect(sayBox().value).toBe('');
  });

  it('Ctrl+Enter elsewhere leaves a half-typed message alone', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.change(sayBox(), { target: { value: 'can the' } });
    const editor = screen.getByTestId('code-editor');
    editor.focus();
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true });
    expect(actions.say).not.toHaveBeenCalled();
    expect(actions.ask).toHaveBeenCalledTimes(1);
    expect(sayBox().value).toBe('can the');
  });

  it('typed Chinese goes to the coach only: there is nothing for the interviewer to answer', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.change(sayBox(), { target: { value: '左边界只能往右移' } });
    fireEvent.click(screen.getByRole('button', { name: /^Ask Ctrl\+Enter$/ }));
    expect(actions.say).toHaveBeenCalledWith('左边界只能往右移');
    expect(actions.ask).not.toHaveBeenCalled();
  });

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
  });

  it('a blank message box changes nothing', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    const input = sayBox();
    input.focus();
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    expect(actions.say).not.toHaveBeenCalled();
    expect(actions.ask).toHaveBeenCalledTimes(1);
  });
});

describe('Chinese help with a blocked microphone', () => {
  const CHORD = { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true };
  function zhButton(): HTMLButtonElement {
    return screen.getByRole('button', { name: /Hold to say it in Chinese/ }) as HTMLButtonElement;
  }

  it('cannot be held while the browser blocks the microphone, and points at typing instead', async () => {
    const permissions = fakePermissions('denied');
    const { actions } = renderRoom({ ...fixture('micBlocked'), voiceMuted: false }, { permissions });
    await settle();
    expect(zhButton().disabled).toBe(true);
    expect(zhButton().title).toMatch(/type Chinese in the English coach box/i);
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
