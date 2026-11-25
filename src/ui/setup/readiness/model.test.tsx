// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OnDeviceState } from '@/contracts';
import { deferred } from '../fakeServices';
import { flush, renderSetup } from '../renderSetup';
import { MODEL_CHECK_TIMEOUT_MS } from './useOnDeviceModel';

afterEach(cleanup);

const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' });
const row = (title: string) => {
  const item = screen.getByText(title).closest('li');
  if (!item) throw new Error(`no checklist row titled ${title}`);
  return item;
};

describe('Get ready: on-device model', () => {
  it('downloads with live progress, then reports the model ready and unlocks Start', async () => {
    const { controls } = await renderSetup({ onDevice: 'downloadable', settings: { lastProblemId: 'two-sum' } });
    const download = deferred<void>();
    let report: (fraction: number) => void = () => {};
    controls.handlers.download = (onProgress) => { report = onProgress; return download.promise; };

    expect(startButton().disabled).toBe(true);
    const button = screen.getByRole('button', { name: 'Download (about 4 GB, one time)' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(controls.calls.download).toBe(1);
    expect(screen.queryByRole('button', { name: 'Download (about 4 GB, one time)' })).toBeNull();
    const bar = screen.getByRole('progressbar', { name: 'On-device model download' });
    expect(bar.getAttribute('aria-valuenow')).toBeNull();

    act(() => report(0.42));
    expect(bar.getAttribute('aria-valuenow')).toBe('42');
    expect(row('On-device model').textContent).toContain('Downloading the on-device model… 42%');

    act(() => report(7));
    expect(bar.getAttribute('aria-valuenow')).toBe('100');

    controls.setOnDevice('available');
    download.resolve();
    await flush();

    expect(row('On-device model').textContent).toContain('The on-device model is ready');
    // Wave 11, decision 4: what the model does now, and no Private mode.
    expect(row('On-device model').textContent).toContain('It listens to each turn on this laptop when the laptop supports that, helps with Chinese and coaches your English.');
    expect(row('On-device model').textContent).not.toContain('Private');
    expect(screen.queryByRole('progressbar', { name: 'On-device model download' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /sent to Gemini in the cloud/ })).toBeNull();
    expect(controls.calls.warmUp).toBe(1);
    expect(startButton().disabled).toBe(false);
  });

  it('says why a download failed and offers it again', async () => {
    const { controls } = await renderSetup({ onDevice: 'downloadable' });
    controls.handlers.download = async () => { throw new Error('Not enough disk space'); };

    fireEvent.click(screen.getByRole('button', { name: 'Download (about 4 GB, one time)' }));
    await flush();

    expect(screen.getByRole('alert').textContent).toContain('The download did not finish (Not enough disk space)');
    expect(screen.getByRole('button', { name: 'Download (about 4 GB, one time)' })).toBeTruthy();
    expect(controls.calls.warmUp).toBe(0);
  });

  it('does not show the stale start-up state as a fact while the first probe is out', async () => {
    // The app reports 'not_responding' until its own start-up probe returns.
    const probe = deferred<'available'>();
    await renderSetup({ lastKnownOnDevice: 'not_responding', onDevice: 'available' }, (controls) => {
      controls.handlers.refreshOnDevice = () => probe.promise;
    });

    expect(row('On-device model').textContent).toContain('Checking for the on-device model…');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /sent to Gemini in the cloud/ })).toBeNull();

    probe.resolve('available');
    await flush();
    expect(row('On-device model').textContent).toContain('The on-device model is ready');
  });

  it('drops an old download error once the model turns out to be ready', async () => {
    const { controls } = await renderSetup({ onDevice: 'downloadable' });
    controls.handlers.download = async () => { controls.setOnDevice('downloading'); throw new Error('The tab lost its connection'); };
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Download (about 4 GB, one time)' }));
      await flush();
      expect(screen.getByRole('alert').textContent).toContain('The download did not finish');

      controls.setOnDevice('available');
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(row('On-device model').textContent).toContain('The on-device model is ready');
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('follows what the app learns by itself while Setup is open', async () => {
    // The app's start-up probe lands while Setup's own probe is still out.
    const probe = deferred<'available'>();
    const { controls } = await renderSetup(
      { lastKnownOnDevice: 'not_responding', onDevice: 'available', settings: { lastProblemId: 'two-sum' } },
      (c) => { c.handlers.refreshOnDevice = () => probe.promise; },
    );
    expect(row('On-device model').textContent).toContain('Checking for the on-device model…');
    expect(startButton().disabled).toBe(true);

    act(() => controls.pushOnDevice('available'));
    expect(row('On-device model').textContent).toContain('The on-device model is ready');
    expect(startButton().disabled).toBe(false);
  });

  it('shows the same state the app acts on, even when probes answer out of order', async () => {
    vi.useFakeTimers();
    try {
      const { controls, services } = await renderSetup({ onDevice: 'downloading' });
      const older = deferred<OnDeviceState>();
      const newer = deferred<OnDeviceState>();
      const answers = [older, newer];
      controls.handlers.refreshOnDevice = () => (answers.shift() ?? newer).promise;

      await act(async () => { await vi.advanceTimersByTimeAsync(4000); }); // the background poll asks
      fireEvent.click(screen.getByRole('button', { name: 'Check again' })); // then the user asks
      newer.resolve('available');
      await flush();
      older.resolve('downloading');
      await flush();

      // The app keeps the answer that arrived last, and that is what an interview would run on:
      // the row must not say "ready" while the app believes otherwise.
      expect(services.onDevice()).toBe('downloading');
      expect(row('On-device model').textContent).toContain('The browser is downloading the on-device model');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a state the app already knows at once on a later visit, while it re-checks', async () => {
    const probe = deferred<'downloadable'>();
    await renderSetup({ lastKnownOnDevice: 'downloadable', onDevice: 'downloadable' }, (c) => {
      c.handlers.refreshOnDevice = () => probe.promise;
    });
    // Wave 11, decision 4: the row says what the model does now; it does not run the interviewer.
    expect(row('On-device model').textContent).toContain('This laptop can run the on-device model, which can listen to each turn, help with Chinese and coach your English. It is a one-time download.');
    expect(row('On-device model').textContent).not.toContain('Private');
    expect(screen.getByRole('button', { name: 'Download (about 4 GB, one time)' })).toBeTruthy();
    // The cloud-mode consent is the checkbox under "How the interviewer runs".
    expect(screen.getByRole('checkbox', { name: /Cloud mode/ }).closest('label')?.textContent).toMatch(/sent to Gemini in the cloud/);
  });

  it('lets the user check again when the browser says this device cannot run the model', async () => {
    // Chrome can answer "unavailable" for a moment right after it starts.
    const { controls } = await renderSetup({ onDevice: 'unavailable', settings: { lastProblemId: 'two-sum' } });
    expect(row('On-device model').textContent).toContain('This device cannot run the on-device model');
    expect(screen.getByRole('checkbox', { name: /Cloud mode/ }).closest('label')?.textContent).toMatch(/sent to Gemini in the cloud/);

    controls.setOnDevice('available');
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await flush();
    expect(row('On-device model').textContent).toContain('The on-device model is ready');
    expect(startButton().disabled).toBe(false);
  });

  it('retries a model that did not answer', async () => {
    const { controls } = await renderSetup({ onDevice: 'not_responding' });
    expect(row('On-device model').textContent).toContain('did not answer');
    const before = controls.calls.refreshOnDevice;

    controls.setOnDevice('available');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flush();

    expect(controls.calls.refreshOnDevice).toBe(before + 1);
    expect(row('On-device model').textContent).toContain('The on-device model is ready');
  });

  it('stops waiting for a model probe that never answers, so a start in cloud mode stays possible', async () => {
    vi.useFakeTimers();
    try {
      const { controls } = await renderSetup(
        { lastKnownOnDevice: 'not_responding', onDevice: 'not_responding', settings: { lastProblemId: 'two-sum' } },
        (c) => { c.handlers.refreshOnDevice = () => new Promise<OnDeviceState>(() => {}); },
      );
      expect(row('On-device model').textContent).toContain('Checking for the on-device model…');
      expect(startButton().disabled).toBe(true);

      await act(async () => { await vi.advanceTimersByTimeAsync(MODEL_CHECK_TIMEOUT_MS); });
      expect(row('On-device model').textContent).toContain('did not answer');
      fireEvent.click(screen.getByRole('checkbox', { name: /Cloud mode/ }));
      expect(startButton().disabled).toBe(false);

      // Retry hangs the same way: its spinner must not stay for good either.
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(screen.getByRole('button', { name: 'Retrying…' })).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(MODEL_CHECK_TIMEOUT_MS); });
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Retry' }).disabled).toBe(false);

      // A late answer still counts: the screen follows what the app knows.
      act(() => controls.pushOnDevice('available'));
      expect(row('On-device model').textContent).toContain('The on-device model is ready');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps checking on its own while the browser downloads the model in the background', async () => {
    vi.useFakeTimers();
    try {
      const { controls } = await renderSetup({ onDevice: 'downloading' });
      expect(row('On-device model').textContent).toContain('The browser is downloading the on-device model');
      expect(screen.getByRole('progressbar', { name: 'On-device model download' }).getAttribute('aria-valuenow')).toBeNull();

      controls.setOnDevice('available');
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(row('On-device model').textContent).toContain('The on-device model is ready');

      const settled = controls.calls.refreshOnDevice;
      await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
      expect(controls.calls.refreshOnDevice).toBe(settled);
    } finally {
      vi.useRealTimers();
    }
  });
});
