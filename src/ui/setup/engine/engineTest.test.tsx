// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MicCheckResult } from '@/contracts';
import { deferred, fakeMicCheck } from '../fakeServices';
import type { FakeMicCheck } from '../fakeServices';
import { flush, renderSetup } from '../renderSetup';
import { MIC_CHECK_MAX_MS } from './EngineTest';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const card = () => {
  const section = screen.getByRole('heading', { name: /Speech engine/ }).closest('section');
  if (!section) throw new Error('no Speech engine card');
  return within(section);
};
const testButton = () => card().getByRole<HTMLButtonElement>('button', { name: /Test: say one sentence|Test again/ });
const PICKED = { lastProblemId: 'two-sum' };
const result = () => document.querySelector('.mic-result')?.textContent;

function setupWith(check: FakeMicCheck, options: Parameters<typeof renderSetup>[0] = {}) {
  return renderSetup(options, (c) => { c.handlers.createMicCheck = () => check; });
}

describe('Speech engine: Test: say one sentence', () => {
  it('records for the chosen engine and shows one line of what it heard', async () => {
    const check = fakeMicCheck({ heard: 'I would use a hash map.' });
    await setupWith(check);
    expect(card().getByText('Say one sentence and see what the engine hears.')).toBeTruthy();
    fireEvent.click(testButton());
    expect(check.engines).toEqual(['nano']);
    await flush();
    expect(card().getByText('Listening. Say one sentence, then press Stop.')).toBeTruthy();

    fireEvent.click(card().getByRole('button', { name: 'Stop' }));
    await flush();
    expect(check.stops).toBe(1);
    expect(result()).toBe('Gemini Nano heard: I would use a hash map.');
    expect(check.disposed).toBe(true);
    expect(card().getByRole('button', { name: 'Test again' })).toBeTruthy();
  });

  it('names Whisper when Whisper heard it', async () => {
    const check = fakeMicCheck();
    await setupWith(check, { settings: { speechEngine: 'whisper' }, permissions: { 'loopback-network': 'granted' } });
    await flush();
    fireEvent.click(testButton());
    await flush();
    fireEvent.click(card().getByRole('button', { name: 'Stop' }));
    await flush();
    expect(check.engines).toEqual(['whisper']);
    expect(result()).toBe('Whisper heard: Hello there.');
  });

  it('waits until the engine is ready', async () => {
    await renderSetup({ settings: { speechEngine: 'whisper' } });
    expect(testButton().disabled).toBe(true);
    expect(card().getByText('The test can run once this engine is ready.')).toBeTruthy();
  });

  it('shows the engine’s problem when it heard nothing', async () => {
    await setupWith(fakeMicCheck({ heard: null, lang: null, problem: 'Gemini Nano did not answer.' }));
    fireEvent.click(testButton());
    await flush();
    fireEvent.click(card().getByRole('button', { name: 'Stop' }));
    await flush();
    expect(card().getByText('Gemini Nano did not answer.')).toBeTruthy();
    expect(card().queryByText(/heard:/)).toBeNull();
  });

  it('says why when the microphone does not open, and can try again', async () => {
    const first = fakeMicCheck();
    first.onStart = async () => { throw new Error('No microphone was found.'); };
    const second = fakeMicCheck();
    const queue = [first, second];
    const { controls } = await renderSetup({}, (c) => {
      c.handlers.createMicCheck = () => queue.shift() ?? fakeMicCheck();
    });
    fireEvent.click(testButton());
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('No microphone was found');
    expect(first.disposed).toBe(true);

    fireEvent.click(card().getByRole('button', { name: 'Test again' }));
    await flush();
    expect(controls.calls.micChecks).toHaveLength(2);
    expect(card().getByText('Listening. Say one sentence, then press Stop.')).toBeTruthy();
  });

  it('stops by itself after 10 s', async () => {
    vi.useFakeTimers();
    const check = fakeMicCheck();
    await setupWith(check);
    fireEvent.click(testButton());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(check.stops).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(MIC_CHECK_MAX_MS); });
    expect(check.stops).toBe(1);
    expect(result()).toBe('Gemini Nano heard: Hello there.');
  });

  it('is disposed on unmount, also while it is still hearing', async () => {
    const check = fakeMicCheck();
    const hearing = deferred<MicCheckResult>();
    check.onStop = () => hearing.promise;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { view } = await setupWith(check);
    fireEvent.click(testButton());
    await flush();
    fireEvent.click(card().getByRole('button', { name: 'Stop' }));
    // A second click while hearing does nothing more.
    fireEvent.click(card().getByRole('button', { name: 'Hearing…' }));
    expect(check.stops).toBe(1);
    expect(check.starts).toBe(1);
    view.unmount();
    expect(check.disposed).toBe(true);
    hearing.resolve({ heard: 'late', lang: null, problem: null });
    await flush();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('a start or stop that throws at once does not leave the test busy', async () => {
    const first = fakeMicCheck();
    first.start = () => { first.starts += 1; throw new Error('No microphone API in this browser.'); };
    const second = fakeMicCheck();
    second.stop = () => { second.stops += 1; throw new Error('Stop failed.'); };
    const queue = [first, second];
    await renderSetup({}, (c) => { c.handlers.createMicCheck = () => queue.shift() ?? fakeMicCheck(); });

    fireEvent.click(testButton());
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('No microphone API in this browser');
    expect(first.disposed).toBe(true);

    fireEvent.click(testButton());
    await flush();
    fireEvent.click(card().getByRole('button', { name: 'Stop' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('Stop failed');
    expect(second.disposed).toBe(true);
    expect(testButton().disabled).toBe(false);
  });

  it('unmounting while listening clears the 10 s stop', async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const check = fakeMicCheck();
    const { view } = await setupWith(check);
    fireEvent.click(testButton());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    view.unmount();
    expect(check.disposed).toBe(true);
    await vi.advanceTimersByTimeAsync(MIC_CHECK_MAX_MS * 2);
    expect(check.stops).toBe(0);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('switching the engine ends a running test', async () => {
    const check = fakeMicCheck();
    await setupWith(check, { permissions: { 'loopback-network': 'granted' } });
    fireEvent.click(testButton());
    await flush();
    fireEvent.click(card().getByRole('radio', { name: /Whisper on your GPU/ }));
    expect(check.disposed).toBe(true);
    expect(check.stops).toBe(0);
  });

  it('Start interview ends a running test before the session opens the microphone', async () => {
    const check = fakeMicCheck();
    const { onStart } = await setupWith(check, { settings: PICKED });
    let disposedAtStart: boolean | null = null;
    onStart.mockImplementation(() => { disposedAtStart = check.disposed; return Promise.resolve(); });
    fireEvent.click(testButton());
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Start interview' }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(disposedAtStart).toBe(true);
    expect(check.stops).toBe(0);
  });

  it('makes no test until the user asks for one', async () => {
    const { controls } = await renderSetup();
    expect(controls.calls.micChecks).toHaveLength(0);
  });
});
