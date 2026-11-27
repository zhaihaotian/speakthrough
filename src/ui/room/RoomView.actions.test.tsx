// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_METER } from '@/contracts';
import { fixture } from './fixtures';
import { renderRoom, spyActions } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(cleanup);

/** Lets a settled promise's handlers run inside act(). */
async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('conversation buttons', () => {
  it('Replay and Slower replay that line, Slower at 0.8', () => {
    const { actions, container } = renderRoom(fixture('clarifying'));
    const answer = container.querySelectorAll('.line.ivw')[1] as HTMLElement;
    fireEvent.click(within(answer).getByRole('button', { name: /^Replay/ }));
    expect(actions.replay).toHaveBeenLastCalledWith('line-4');
    fireEvent.click(within(answer).getByRole('button', { name: /^Slower/ }));
    expect(actions.replay).toHaveBeenLastCalledWith('line-4', 0.8);
    expect(actions.replay).toHaveBeenCalledTimes(2);
  });

  it('the chip asks about its own line', () => {
    const { actions } = renderRoom(fixture('askChip'));
    fireEvent.click(screen.getByRole('button', { name: /Ask the interviewer\?/ }));
    expect(actions.ask).toHaveBeenCalledTimes(1);
    expect(actions.ask).toHaveBeenCalledWith('line-5');
  });
});

describe('editor card', () => {
  it('Run runs and "I\'m done" says done', () => {
    const { actions } = renderRoom(fixture('runOutput'));
    fireEvent.click(screen.getByRole('button', { name: /Run/ }));
    fireEvent.click(screen.getByRole('button', { name: "I'm done" }));
    expect(actions.run).toHaveBeenCalledTimes(1);
    expect(actions.done).toHaveBeenCalledTimes(1);
  });

  it('shows a failed run instead of dropping the rejection', async () => {
    const actions = spyActions();
    actions.run.mockRejectedValueOnce(new Error('the Python worker stopped'));
    renderRoom(fixture('runOutput'), { actions });
    fireEvent.click(screen.getByRole('button', { name: /Run/ }));
    await flush();
    expect(screen.getByRole('alert').textContent).toBe('Run failed: the Python worker stopped');

    fireEvent.click(screen.getByRole('button', { name: /Run/ }));
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('cannot run or finish twice while a run or the hidden tests are going', () => {
    const { show } = renderRoom({ ...fixture('runOutput'), running: true });
    expect((screen.getByRole('button', { name: /Running…/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: "I'm done" }) as HTMLButtonElement).disabled).toBe(true);
    show({ ...fixture('runOutput'), judging: true });
    expect((screen.getByRole('button', { name: /Run/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: "I'm done" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('typing in the editor updates the code', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.change(screen.getByTestId('code-editor'), { target: { value: 'def f():\n    return 1\n' } });
    expect(actions.setCode).toHaveBeenCalledWith('def f():\n    return 1\n');
  });

  it('the editor is read-only once the interview is no longer live', () => {
    renderRoom({ ...fixture('abba'), status: 'finishing' });
    expect((screen.getByTestId('code-editor') as HTMLTextAreaElement).readOnly).toBe(true);
  });

  it('adds a trimmed input and ignores an empty one', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    const input = screen.getByLabelText('Add your own input, as Python values') as HTMLInputElement;
    const form = input.closest('form') as HTMLFormElement;

    fireEvent.submit(form);
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.submit(form);
    expect(actions.addCustomInput).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '  [1, 2, 3], 5 ' } });
    fireEvent.submit(form);
    expect(actions.addCustomInput).toHaveBeenCalledWith('[1, 2, 3], 5');
    expect(input.value).toBe('');
  });

  it('removes an input by its position', () => {
    const { actions } = renderRoom({ ...fixture('runFailing') });
    fireEvent.click(screen.getByRole('button', { name: 'Remove input 5' }));
    expect(actions.removeCustomInput).toHaveBeenCalledWith(1);
  });
});

describe('coach input', () => {
  it('sends typed Chinese (or a how-do-you-say question) and clears', () => {
    const { actions } = renderRoom(fixture('tip'));
    const input = screen.getByLabelText('Type Chinese, or ask how to say something') as HTMLInputElement;
    expect(input.placeholder).toBe('Type Chinese, or ask how to say something');
    fireEvent.change(input, { target: { value: ' 边界情况 ' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    expect(actions.zhText).toHaveBeenCalledWith('边界情况');
    expect(input.value).toBe('');
  });

  it('shows the friendly empty state before the first tip', () => {
    const { container } = renderRoom(fixture('thinkingAloud'));
    expect(container.querySelector('.tiplist .empty')?.textContent).toContain('Phrasing tips show up here quietly');
  });
});

describe('app bar', () => {
  it('opens "Where the AI ran" with per-task counts and the calls of this session', () => {
    const view = fixture('offline');
    renderRoom(view);
    const meter = screen.getByRole('button', { name: /AI calls so far/ });
    expect(meter.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(meter);

    const panel = screen.getByRole('dialog', { name: 'Where the AI ran' });
    expect(meter.getAttribute('aria-expanded')).toBe('true');
    expect(panel.textContent).toContain(`AI inference: ${view.meter.onDevice} on this device · ${view.meter.cloud} in the cloud`);
    const rows = within(panel).getAllByRole('row').map((r) => r.textContent);
    expect(rows).toContain('Hearing what you said110');
    expect(rows).toContain(`Interviewer0${view.meter.cloud - 1}`);
    expect(rows).toContain('Complexity check of your code01');
    // The voice is not a row of the inference table: it has its own sentence.
    expect(rows.some((r) => r?.includes('voice'))).toBe(false);
    expect(panel.querySelector('.aipanel-voice')?.textContent).toBe(
      `The cloud voice read ${view.meter.voice} interviewer lines aloud, with the first sound after 0.8s on average. It only reads the interviewer's lines out, so it is counted here, not as cloud inference.`,
    );
    const log = Array.from(panel.querySelectorAll('.aipanel-log li')).map((li) => li.textContent);
    expect(log[0]).toBe('17:30☁ cloudComplexity checkyour code + the problem');
    expect(log[log.length - 1]).toBe('00:00⚡ on deviceHearingyour voice (one turn)');
  });

  it('closes the panel on Escape and on a click elsewhere', () => {
    renderRoom(fixture('offline'));
    const meter = screen.getByRole('button', { name: /AI calls so far/ });
    fireEvent.click(meter);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(meter);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says so when there is nothing to show yet', () => {
    renderRoom({ ...fixture('thinkingAloud'), meter: EMPTY_METER, privacyLog: [] });
    fireEvent.click(screen.getByRole('button', { name: /AI calls so far/ }));
    const panel = screen.getByRole('dialog');
    expect(panel.textContent).toContain('No AI calls yet.');
    expect(panel.textContent).toContain('Nothing yet.');
    expect(panel.textContent).toContain('No line has been read by the cloud voice so far.');
  });

  it('the meter button names all three counts for assistive tech', () => {
    const view = fixture('offline');
    renderRoom(view);
    const meter = screen.getByRole('button', { name: /AI calls so far/ });
    expect(meter.getAttribute('aria-label')).toContain(`${view.meter.onDevice} on this device`);
    expect(meter.getAttribute('aria-label')).toContain(`${view.meter.cloud} in the cloud`);
    expect(meter.getAttribute('aria-label')).toContain(`${view.meter.voice} lines read aloud by the cloud voice, counted separately`);
  });

  it('has no Cloud mode tag', () => {
    const { container } = renderRoom(fixture('thinkingAloud'));
    expect(container.querySelector('.appbar')?.textContent).not.toMatch(/Cloud mode/);
  });

  it('asks before leaving a running interview', () => {
    const { onLeave } = renderRoom(fixture('thinkingAloud'));
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(onLeave).not.toHaveBeenCalled();
    expect(screen.getByText('Leave without a report?')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.queryByText('Leave without a report?')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});
