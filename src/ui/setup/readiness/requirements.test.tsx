// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../fakeServices';
import { flush, renderSetup } from '../renderSetup';
import type { MicRequest } from './access';
import { micStatus } from './useMicrophone';

afterEach(cleanup);

const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' });
const row = (title: string) => {
  const item = screen.getByText(title, { selector: '.ready-title' }).closest('li');
  if (!item) throw new Error(`no requirement row titled ${title}`);
  return item;
};
const PICKED = { lastProblemId: 'two-sum' };

describe('Requirements: the microphone', () => {
  it('asks for the microphone in the click, then reports it allowed and lets Start go', async () => {
    const { controls } = await renderSetup({ permissions: { microphone: 'prompt' }, settings: PICKED });
    expect(row('Microphone').textContent).toContain('Allow the microphone so the interviewer can hear you.');
    expect(startButton().disabled).toBe(true);
    expect(screen.getByText('Waiting for: the microphone.')).toBeTruthy();

    const answer = deferred<MicRequest>();
    controls.handlers.requestMicrophone = () => answer.promise;
    fireEvent.click(screen.getByRole('button', { name: 'Allow microphone' }));
    fireEvent.click(screen.getByRole('button', { name: 'Waiting…' }));
    expect(controls.calls.requestMicrophone).toBe(1);
    expect(row('Microphone').textContent).toContain("Answer the question Chrome shows");

    act(() => controls.setPermission('microphone', 'granted'));
    answer.resolve('granted');
    await flush();
    expect(row('Microphone').textContent).toContain('The microphone is allowed.');
    expect(startButton().disabled).toBe(false);
  });

  it('a blocked microphone is a red row with what to do, never "type instead"', async () => {
    const { controls } = await renderSetup({ permissions: { microphone: 'denied' }, settings: PICKED });
    const text = row('Microphone').textContent ?? '';
    expect(text).toContain('Chrome blocks the microphone for this page.');
    expect(text).not.toMatch(/type/i);
    expect(startButton().disabled).toBe(true);

    // Allowed later in the address bar: the row follows the browser at once.
    act(() => controls.setPermission('microphone', 'granted'));
    await flush();
    expect(row('Microphone').textContent).toContain('The microphone is allowed.');
  });

  it('says when no microphone is connected, and checks again on request', async () => {
    const { controls } = await renderSetup({ permissions: { microphone: 'prompt' } });
    controls.handlers.requestMicrophone = async () => 'missing';
    fireEvent.click(screen.getByRole('button', { name: 'Allow microphone' }));
    await flush();
    expect(row('Microphone').textContent).toContain('No microphone was found.');

    controls.handlers.requestMicrophone = async () => { controls.setPermission('microphone', 'granted'); return 'granted'; };
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await flush();
    expect(row('Microphone').textContent).toContain('The microphone is allowed.');
  });

  it('micStatus: the browser’s answer wins whenever it gives one', () => {
    expect(micStatus(null, null)).toBe('checking');
    expect(micStatus('granted', null)).toBe('ready');
    expect(micStatus('granted', 'missing')).toBe('missing');
    expect(micStatus('prompt', 'granted')).toBe('ask');
    expect(micStatus('prompt', 'denied')).toBe('denied');
    expect(micStatus('prompt', 'missing')).toBe('missing');
    expect(micStatus('denied', 'granted')).toBe('denied');
    // A browser that cannot say: the request's own result.
    expect(micStatus('unknown', null)).toBe('ask');
    expect(micStatus('unknown', 'granted')).toBe('ready');
    expect(micStatus('unknown', 'failed')).toBe('failed');
  });
});

describe('Requirements: Python', () => {
  it('preloads Python on mount and follows the runner status; Start waits for it', async () => {
    const { controls } = await renderSetup({ runnerStatus: 'loading', settings: PICKED });
    controls.handlers.preload = () => new Promise<void>(() => {});
    expect(controls.calls.preload).toBeGreaterThanOrEqual(1);
    act(() => controls.setRunnerStatus('loading'));
    expect(row('Python').textContent).toContain('Loading Python');
    expect(startButton().disabled).toBe(true);
    act(() => controls.setRunnerStatus('ready'));
    expect(row('Python').textContent).toContain('Python is ready');
    expect(startButton().disabled).toBe(false);
  });

  it('shows a failure when preload rejects even if the runner never reports an error state', async () => {
    await renderSetup({ runnerStatus: 'idle' }, (controls) => {
      controls.handlers.preload = async () => { throw new Error('The worker script did not load'); };
    });
    expect(row('Python').textContent).toContain('Python did not load (The worker script did not load)');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('says why Python did not load, in the runner’s own words', async () => {
    const { controls } = await renderSetup({ runnerStatus: 'error', runnerError: 'The Python files could not be downloaded' });
    expect(row('Python').textContent).toContain('Python did not load (The Python files could not be downloaded)');
    act(() => controls.setRunnerStatus('loading'));
    act(() => controls.setRunnerStatus('error', 'Python took too long to start'));
    expect(row('Python').textContent).toContain('Python did not load (Python took too long to start)');
    expect(row('Python').textContent).not.toContain('could not be downloaded');
  });

  it('retries a failed load', async () => {
    const { controls } = await renderSetup({ runnerStatus: 'error' });
    const before = controls.calls.preload;
    controls.handlers.preload = async () => { controls.setRunnerStatus('ready'); };
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flush();
    expect(controls.calls.preload).toBe(before + 1);
    expect(row('Python').textContent).toContain('Python is ready');
  });
});

describe('Requirements: the connection to Gemini', () => {
  it('checks once, shows a red row when down, and retries on request', async () => {
    const { controls } = await renderSetup({ cloud: false, settings: PICKED });
    expect(controls.calls.cloud).toBe(1);
    expect(row('Connection to Gemini').textContent).toContain('Gemini in the cloud cannot be reached right now.');
    expect(startButton().disabled).toBe(true);

    controls.setCloud(true);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flush();
    expect(controls.calls.cloud).toBe(2);
    expect(row('Connection to Gemini').textContent).toContain('Connected.');
    expect(startButton().disabled).toBe(false);
  });

  it('offline is one plain red sentence, with no promise of what still works', async () => {
    const { controls } = await renderSetup({ online: false });
    const text = row('Connection to Gemini').textContent ?? '';
    expect(text).toContain("You're offline.");
    expect(text).not.toMatch(/built-in|fixed rules|still practice|waits/);
    expect(controls.calls.cloud).toBe(0);

    act(() => controls.setOnline(true));
    await flush();
    expect(controls.calls.cloud).toBe(1);
    expect(row('Connection to Gemini').textContent).toContain('Connected.');
  });

  it('does not take an answer from before the network dropped as the state after it came back', async () => {
    const before = deferred<boolean>();
    const after = deferred<boolean>();
    const answers = [before, after];
    const { controls } = await renderSetup({}, (c) => {
      c.handlers.cloud = () => (answers.shift() ?? after).promise;
    });
    act(() => controls.setOnline(false));
    act(() => controls.setOnline(true));
    await flush();
    expect(controls.calls.cloud).toBe(2);

    before.resolve(false);
    await flush();
    expect(row('Connection to Gemini').textContent).toContain('Checking the connection to Gemini');
    after.resolve(true);
    await flush();
    expect(row('Connection to Gemini').textContent).toContain('Connected.');
  });

  it('stops waiting for a check that never answers, offers Retry, and believes a late answer', async () => {
    vi.useFakeTimers();
    try {
      const slow = deferred<boolean>();
      await renderSetup({}, (c) => { c.handlers.cloud = () => slow.promise; });
      await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
      expect(row('Connection to Gemini').textContent).toContain('cannot be reached right now');
      expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
      slow.resolve(true);
      await flush();
      expect(row('Connection to Gemini').textContent).toContain('Connected.');
    } finally {
      vi.useRealTimers();
    }
  });
});
