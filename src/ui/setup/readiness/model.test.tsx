// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OnDeviceState } from '@/contracts';
import { deferred } from '../fakeServices';
import { flush, renderSetup } from '../renderSetup';
import { NANO_TITLE } from './NanoRow';
import { MODEL_CHECK_TIMEOUT_MS } from './useOnDeviceModel';

afterEach(cleanup);

const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' });
const row = (title = NANO_TITLE) => {
  const item = screen.getByText(title, { selector: '.ready-title' }).closest('li');
  if (!item) throw new Error(`no requirement row titled ${title}`);
  return item;
};
const DOWNLOAD = 'Download Gemini Nano (about 4 GB)';

describe('Requirements: Gemini Nano in Chrome', () => {
  it('downloads with live progress, then reports the model ready and unlocks Start', async () => {
    const { controls } = await renderSetup({ onDevice: 'downloadable', settings: { lastProblemId: 'two-sum' } });
    const download = deferred<void>();
    let report: (fraction: number) => void = () => {};
    controls.handlers.download = (onProgress) => { report = onProgress; return download.promise; };

    expect(startButton().disabled).toBe(true);
    const button = screen.getByRole('button', { name: DOWNLOAD });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(controls.calls.download).toBe(1);
    expect(screen.queryByRole('button', { name: DOWNLOAD })).toBeNull();
    const bar = screen.getByRole('progressbar', { name: 'Gemini Nano download' });
    expect(bar.getAttribute('aria-valuenow')).toBeNull();

    act(() => report(0.42));
    expect(bar.getAttribute('aria-valuenow')).toBe('42');
    expect(row().textContent).toContain('Downloading Gemini Nano… 42%');

    act(() => report(7));
    expect(bar.getAttribute('aria-valuenow')).toBe('100');

    controls.setOnDevice('available');
    download.resolve();
    await flush();

    expect(row().textContent).toContain('Gemini Nano is ready, with audio input.');
    expect(screen.queryByRole('progressbar', { name: 'Gemini Nano download' })).toBeNull();
    expect(controls.calls.warmUp).toBe(1);
    expect(startButton().disabled).toBe(false);
  });

  it('says why a download failed and offers it again', async () => {
    const { controls } = await renderSetup({ onDevice: 'downloadable' });
    controls.handlers.download = async () => { throw new Error('Not enough disk space'); };

    fireEvent.click(screen.getByRole('button', { name: DOWNLOAD }));
    await flush();

    expect(screen.getByRole('alert').textContent).toContain('The download did not finish (Not enough disk space)');
    expect(screen.getByRole('button', { name: DOWNLOAD })).toBeTruthy();
    expect(controls.calls.warmUp).toBe(0);
  });

  it('does not show the stale start-up state as a fact while the first probe is out', async () => {
    // The app reports 'not_responding' until its own start-up probe returns.
    const probe = deferred<'available'>();
    await renderSetup({ lastKnownOnDevice: 'not_responding', onDevice: 'available' }, (controls) => {
      controls.handlers.refreshOnDevice = () => probe.promise;
    });

    expect(row().textContent).toContain('Checking for Gemini Nano in Chrome…');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();

    probe.resolve('available');
    await flush();
    expect(row().textContent).toContain('Gemini Nano is ready');
  });

  it('drops an old download error once the model turns out to be ready', async () => {
    const { controls } = await renderSetup({ onDevice: 'downloadable' });
    controls.handlers.download = async () => { controls.setOnDevice('downloading'); throw new Error('The tab lost its connection'); };
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: DOWNLOAD }));
      await flush();
      expect(screen.getByRole('alert').textContent).toContain('The download did not finish');

      controls.setOnDevice('available');
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(row().textContent).toContain('Gemini Nano is ready');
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
    expect(row().textContent).toContain('Checking for Gemini Nano in Chrome…');
    expect(startButton().disabled).toBe(true);

    act(() => controls.pushOnDevice('available'));
    expect(row().textContent).toContain('Gemini Nano is ready');
    // The Nano engine also waits for its audio input check.
    await flush();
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
      expect(row().textContent).toContain('Chrome is downloading Gemini Nano');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a state the app already knows at once on a later visit, while it re-checks', async () => {
    const probe = deferred<'downloadable'>();
    await renderSetup({ lastKnownOnDevice: 'downloadable', onDevice: 'downloadable' }, (c) => {
      c.handlers.refreshOnDevice = () => probe.promise;
    });
    expect(row().textContent).toContain('Gemini Nano runs inside Chrome on this laptop. It is a one-time download.');
    expect(screen.getByRole('button', { name: DOWNLOAD })).toBeTruthy();
  });

  it('a machine without Gemini Nano gets a red row and cannot start', async () => {
    await renderSetup({ onDevice: 'unsupported', settings: { lastProblemId: 'two-sum' } });
    expect(row().textContent).toContain('Speakthrough needs desktop Chrome with Gemini Nano. This browser does not have it.');
    expect(row().querySelector('.tone-error')).not.toBeNull();
    expect(startButton().disabled).toBe(true);
    expect(screen.queryByText(/cloud mode|runs in the cloud/i)).toBeNull();
  });

  it('lets the user check again when the browser says this device cannot run the model', async () => {
    // Chrome can answer "unavailable" for a moment right after it starts.
    const { controls } = await renderSetup({ onDevice: 'unavailable', settings: { lastProblemId: 'two-sum' } });
    expect(row().textContent).toContain('Speakthrough needs desktop Chrome with Gemini Nano. This device cannot run it.');
    expect(startButton().disabled).toBe(true);

    controls.setOnDevice('available');
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await flush();
    expect(row().textContent).toContain('Gemini Nano is ready');
    expect(startButton().disabled).toBe(false);
  });

  it('retries a model that did not answer', async () => {
    const { controls } = await renderSetup({ onDevice: 'not_responding' });
    expect(row().textContent).toContain('did not answer');
    const before = controls.calls.refreshOnDevice;

    controls.setOnDevice('available');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flush();

    expect(controls.calls.refreshOnDevice).toBe(before + 1);
    expect(row().textContent).toContain('Gemini Nano is ready');
  });

  it('stops waiting for a model probe that never answers, and offers Retry', async () => {
    vi.useFakeTimers();
    try {
      const { controls } = await renderSetup(
        { lastKnownOnDevice: 'not_responding', onDevice: 'not_responding', settings: { lastProblemId: 'two-sum' } },
        (c) => { c.handlers.refreshOnDevice = () => new Promise<OnDeviceState>(() => {}); },
      );
      expect(row().textContent).toContain('Checking for Gemini Nano in Chrome…');
      expect(startButton().disabled).toBe(true);

      await act(async () => { await vi.advanceTimersByTimeAsync(MODEL_CHECK_TIMEOUT_MS); });
      expect(row().textContent).toContain('did not answer');
      expect(startButton().disabled).toBe(true);

      // Retry hangs the same way: its spinner must not stay for good either.
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(screen.getByRole('button', { name: 'Retrying…' })).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(MODEL_CHECK_TIMEOUT_MS); });
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Retry' }).disabled).toBe(false);

      // A late answer still counts: the screen follows what the app knows.
      act(() => controls.pushOnDevice('available'));
      await flush();
      expect(row().textContent).toContain('Gemini Nano is ready');
      expect(startButton().disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps checking on its own while the browser downloads the model in the background', async () => {
    vi.useFakeTimers();
    try {
      const { controls } = await renderSetup({ onDevice: 'downloading' });
      expect(row().textContent).toContain('Chrome is downloading Gemini Nano');
      expect(screen.getByRole('progressbar', { name: 'Gemini Nano download' }).getAttribute('aria-valuenow')).toBeNull();

      controls.setOnDevice('available');
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(row().textContent).toContain('Gemini Nano is ready');

      const settled = controls.calls.refreshOnDevice;
      await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
      expect(controls.calls.refreshOnDevice).toBe(settled);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Requirements: Gemini Nano audio input', () => {
  it('is asked once the model is there, and downloads in a click with progress', async () => {
    const { controls } = await renderSetup({ onDeviceAudio: 'downloadable', settings: { lastProblemId: 'two-sum' } });
    expect(row().textContent).toContain('To use it as the speech engine, download its audio input too.');
    // The requirement itself is met; only the Nano engine waits for its audio input.
    expect(screen.getByText('Waiting for: Gemini Nano audio input.')).toBeTruthy();

    const download = deferred<void>();
    let report: (fraction: number) => void = () => {};
    controls.handlers.downloadAudio = (onProgress) => { report = onProgress; return download.promise; };
    fireEvent.click(screen.getByRole('button', { name: 'Download audio input' }));
    expect(controls.calls.downloadAudio).toBe(1);
    act(() => report(0.5));
    expect(screen.getByRole('progressbar', { name: 'Audio input download' }).getAttribute('aria-valuenow')).toBe('50');

    controls.setOnDeviceAudio('available');
    download.resolve();
    await flush();
    expect(row().textContent).toContain('Gemini Nano is ready, with audio input.');
    expect(startButton().disabled).toBe(false);
  });

  it('says why an audio download failed', async () => {
    const { controls } = await renderSetup({ onDeviceAudio: 'downloadable' });
    controls.handlers.downloadAudio = async () => { throw new Error('Not enough disk space'); };
    fireEvent.click(screen.getByRole('button', { name: 'Download audio input' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('The download did not finish (Not enough disk space)');
  });

  it('is not asked before the model is available', async () => {
    const { controls } = await renderSetup({ onDevice: 'downloadable' });
    expect(controls.calls.onDeviceAudio).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: DOWNLOAD }));
    await flush();
    expect(controls.calls.onDeviceAudio).toBe(1);
  });

  it('a device whose Nano takes no audio still meets the requirement; the row says to choose Whisper', async () => {
    await renderSetup({ onDeviceAudio: 'unavailable', settings: { lastProblemId: 'two-sum', speechEngine: 'whisper' } });
    expect(row().textContent).toContain('It cannot take audio on this device; choose Whisper as the speech engine.');
    expect(row().querySelector('.tone-ok')).not.toBeNull();
  });
});
