// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MicCheckResult } from '@/contracts';
import { deferred, fakeMicCheck } from '../fakeServices';
import type { FakeMicCheck } from '../fakeServices';
import { flush, renderSetup } from '../renderSetup';
import { MIC_CHECK_MAX_MS } from './MicCheckRow';

afterEach(cleanup);

const row = () => {
  const item = screen.getByText('Microphone').closest('li');
  if (!item) throw new Error('no Microphone row');
  return item;
};

async function setupWith(check: FakeMicCheck) {
  const view = await renderSetup({}, (c) => { c.handlers.createMicCheck = () => check; });
  return view;
}

describe('A23 (setup-ui part): the mic check', () => {
  it('A23: mic check: listens, shows the live draft, then what the recogniser and Gemini Nano heard', async () => {
    const check = fakeMicCheck({ draft: 'i would use a hash map', heard: 'I would use a hash map.' });
    const { controls } = await setupWith(check);
    expect(row().textContent).toContain('Say one sentence and see what the app hears.');

    fireEvent.click(screen.getByRole('button', { name: 'Check your microphone' }));
    expect(controls.calls.micChecks).toHaveLength(1);
    expect(check.starts).toBe(1);
    await flush();
    expect(row().textContent).toContain('Listening.');

    act(() => check.emitDraft('i would use'));
    expect(row().textContent).toContain('i would use');

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await flush();
    expect(check.stops).toBe(1);
    expect(row().textContent).toContain('Recogniser heard: i would use a hash map');
    expect(row().textContent).toContain('Gemini Nano heard: I would use a hash map.');
    expect(check.disposed).toBe(true);
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it('A23: mic check: shows the problem when Gemini Nano could not listen', async () => {
    const check = fakeMicCheck({ draft: 'hello', heard: null, lang: null, problem: 'Gemini Nano cannot take audio on this device.' });
    await setupWith(check);
    fireEvent.click(screen.getByRole('button', { name: 'Check your microphone' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await flush();
    expect(row().textContent).toContain('Recogniser heard: hello');
    expect(row().textContent).not.toContain('Gemini Nano heard:');
    expect(row().textContent).toContain('Gemini Nano cannot take audio on this device.');
  });

  it('A23: mic check: says why when the microphone does not open, and can try again', async () => {
    const first = fakeMicCheck();
    first.onStart = async () => { throw new Error('No microphone was found.'); };
    const second = fakeMicCheck();
    const queue = [first, second];
    const { controls } = await renderSetup({}, (c) => {
      c.handlers.createMicCheck = () => queue.shift() ?? fakeMicCheck();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check your microphone' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('No microphone was found');
    expect(first.disposed).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await flush();
    expect(controls.calls.micChecks).toHaveLength(2);
    expect(row().textContent).toContain('Listening.');
  });

  it('A23: mic check: stops by itself after 10 s', async () => {
    vi.useFakeTimers();
    try {
      const check = fakeMicCheck({ draft: 'one two three' });
      await setupWith(check);
      fireEvent.click(screen.getByRole('button', { name: 'Check your microphone' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(check.stops).toBe(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(MIC_CHECK_MAX_MS); });
      expect(check.stops).toBe(1);
      expect(row().textContent).toContain('Recogniser heard: one two three');
    } finally {
      vi.useRealTimers();
    }
  });

  it('A23: mic check: disposed on unmount, also while it is still hearing', async () => {
    const check = fakeMicCheck();
    const hearing = deferred<MicCheckResult>();
    check.onStop = () => hearing.promise;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { view } = await setupWith(check);
    fireEvent.click(screen.getByRole('button', { name: 'Check your microphone' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    // A second click while hearing does nothing more.
    fireEvent.click(screen.getByRole('button', { name: 'Checking…' }));
    expect(check.stops).toBe(1);
    expect(check.starts).toBe(1);
    view.unmount();
    expect(check.disposed).toBe(true);
    hearing.resolve({ draft: 'late', heard: null, lang: null, problem: null });
    await flush();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('A23: mic check: a failed stop shows the reason and releases the microphone', async () => {
    const check = fakeMicCheck();
    check.onStop = async () => { throw new Error('The recogniser stopped unexpectedly.'); };
    await setupWith(check);
    fireEvent.click(screen.getByRole('button', { name: 'Check your microphone' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('The recogniser stopped unexpectedly');
    expect(check.disposed).toBe(true);
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it('A23: mic check: a start or stop that throws at once does not leave the row busy', async () => {
    const first = fakeMicCheck();
    first.start = () => { first.starts += 1; throw new Error('No microphone API in this browser.'); };
    const second = fakeMicCheck();
    second.stop = () => { second.stops += 1; throw new Error('Stop failed.'); };
    const queue = [first, second];
    await renderSetup({}, (c) => { c.handlers.createMicCheck = () => queue.shift() ?? fakeMicCheck(); });

    fireEvent.click(screen.getByRole('button', { name: 'Check your microphone' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('No microphone API in this browser');
    expect(first.disposed).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('Stop failed');
    expect(second.disposed).toBe(true);
    const again = screen.getByRole<HTMLButtonElement>('button', { name: 'Check again' });
    expect(again.disabled).toBe(false);
  });

  it('A23: mic check: unmounting while listening clears the 10 s stop', async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const check = fakeMicCheck();
      const { view } = await setupWith(check);
      fireEvent.click(screen.getByRole('button', { name: 'Check your microphone' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(row().textContent).toContain('Listening.');
      view.unmount();
      expect(check.disposed).toBe(true);
      await vi.advanceTimersByTimeAsync(MIC_CHECK_MAX_MS * 2);
      expect(check.stops).toBe(0);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
      vi.useRealTimers();
    }
  });

  it('A23: mic check: Start interview ends a running check before the session starts', async () => {
    const check = fakeMicCheck();
    const { onStart } = await renderSetup({ settings: { lastProblemId: 'two-sum' } }, (c) => {
      c.handlers.createMicCheck = () => check;
    });
    let disposedAtStart: boolean | null = null;
    onStart.mockImplementation(() => { disposedAtStart = check.disposed; });
    fireEvent.click(screen.getByRole('button', { name: 'Check your microphone' }));
    await flush();
    expect(row().textContent).toContain('Listening.');

    fireEvent.click(screen.getByRole('button', { name: 'Start interview' }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(disposedAtStart).toBe(true);
    expect(check.stops).toBe(0);
    expect(row().textContent).toContain('Say one sentence and see what the app hears.');
  });

  it('makes no mic check until the user asks for one', async () => {
    const { controls } = await renderSetup();
    expect(controls.calls.micChecks).toHaveLength(0);
  });
});
