// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OnDeviceState } from '@/contracts';
import { deferred } from '../fakeServices';
import { flush, renderSetup } from '../renderSetup';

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
    expect(row('On-device model').textContent).toContain('This laptop can run the interviewer itself');
    expect(screen.getByRole('button', { name: 'Download (about 4 GB, one time)' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /sent to Gemini in the cloud/ })).toBeTruthy();
  });

  it('lets the user check again when the browser says this device cannot run the model', async () => {
    // Chrome can answer "unavailable" for a moment right after it starts.
    const { controls } = await renderSetup({ onDevice: 'unavailable', settings: { lastProblemId: 'two-sum' } });
    expect(row('On-device model').textContent).toContain('This device cannot run the on-device model');
    expect(screen.getByRole('checkbox', { name: /sent to Gemini in the cloud/ })).toBeTruthy();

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

describe('Get ready: speech, Chinese help, Python, cloud', () => {
  it('installs the English speech pack and then reports on-device recognition', async () => {
    const { controls } = await renderSetup({ speech: { supported: true, onDevice: 'downloadable' } });
    expect(screen.getByRole('region', { name: 'Privacy in this mode' }).textContent).toContain('online speech service');

    fireEvent.click(screen.getByRole('button', { name: 'Install the English speech pack' }));
    await flush();

    expect(controls.calls.speechInstall).toBe(1);
    expect(row('Speech recognition').textContent).toContain('Your voice is turned into text on this laptop');
    expect(screen.getByRole('region', { name: 'Privacy in this mode' }).textContent).not.toContain('online speech service');
  });

  it('says so when the speech pack does not install', async () => {
    const { controls } = await renderSetup({ speech: { supported: true, onDevice: 'downloadable' } });
    controls.handlers.speechInstall = async () => false;
    fireEvent.click(screen.getByRole('button', { name: 'Install the English speech pack' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('The speech pack did not install');
    expect(screen.getByRole('button', { name: 'Install the English speech pack' })).toBeTruthy();
  });

  it('points to typing when the browser has no speech recognition', async () => {
    await renderSetup({ speech: { supported: false, onDevice: 'unavailable' } });
    expect(row('Speech recognition').textContent).toContain('You can type your answers instead.');
  });

  it('warns that the online speech service hears the voice when on-device recognition is impossible', async () => {
    await renderSetup({ speech: { supported: true, onDevice: 'unavailable' } });
    expect(row('Speech recognition').textContent).toContain('online speech service will hear your voice');
  });

  it('installs Chinese help with progress', async () => {
    const { controls } = await renderSetup({ zh: { speech: 'downloadable', translator: 'downloadable' } });
    const install = deferred<void>();
    let report: (fraction: number) => void = () => {};
    controls.handlers.zhInstall = (onProgress) => { report = onProgress ?? report; return install.promise; };

    fireEvent.click(screen.getByRole('button', { name: 'Install Chinese help' }));
    act(() => report(0.5));
    expect(screen.getByRole('progressbar', { name: 'Chinese help download' }).getAttribute('aria-valuenow')).toBe('50');

    controls.setZh({ speech: 'available', translator: 'available' });
    install.resolve();
    await flush();
    expect(row('Chinese help').textContent).toContain('Chinese help is ready');
    expect(controls.calls.zhInstall).toBe(1);
  });

  it('treats Chinese help as optional when the browser cannot offer it', async () => {
    const { controls } = await renderSetup({ zh: { speech: 'unavailable', translator: 'unavailable' }, settings: { lastProblemId: 'two-sum' } });
    expect(row('Chinese help').textContent).toContain('not available in this browser');
    expect(startButton().disabled).toBe(false);
    expect(controls.calls.zhInstall).toBe(0);
  });

  it('treats a failed Chinese-help check the same way', async () => {
    await renderSetup({}, (controls) => {
      controls.handlers.zhAvailability = async () => { throw new Error('boom'); };
    });
    expect(row('Chinese help').textContent).toContain('not available in this browser');
  });

  it('offers a re-check when speech recognition could not be checked', async () => {
    let fail = true;
    await renderSetup({}, (controls) => {
      const real = controls.handlers.speechAvailability;
      controls.handlers.speechAvailability = async () => {
        if (fail) throw new Error('boom');
        return real();
      };
    });
    expect(row('Speech recognition').textContent).toContain('could not be checked');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await flush();
    expect(row('Speech recognition').textContent).toContain('Speech recognition is ready');
  });

  it('stops waiting for a speech check that never answers', async () => {
    vi.useFakeTimers();
    try {
      await renderSetup({}, (c) => { c.handlers.speechAvailability = () => new Promise(() => {}); });
      expect(row('Speech recognition').textContent).toContain('Checking speech recognition…');
      await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
      expect(row('Speech recognition').textContent).toContain('could not be checked. You can type your answers instead.');
      expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops waiting for a Chinese-help check that never answers', async () => {
    vi.useFakeTimers();
    try {
      await renderSetup({}, (c) => { c.handlers.zhAvailability = () => new Promise(() => {}); });
      expect(row('Chinese help').textContent).toContain('Checking Chinese help…');
      await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
      expect(row('Chinese help').textContent).toContain('not available in this browser');
    } finally {
      vi.useRealTimers();
    }
  });

  it('preloads Python on mount and follows the runner status', async () => {
    const { controls } = await renderSetup({ runnerStatus: 'loading' });
    controls.handlers.preload = () => new Promise<void>(() => {});
    expect(controls.calls.preload).toBeGreaterThanOrEqual(1);
    act(() => controls.setRunnerStatus('loading'));
    expect(row('Python').textContent).toContain('Loading Python');
    act(() => controls.setRunnerStatus('ready'));
    expect(row('Python').textContent).toContain('Python is ready');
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

    // A later failure with another reason replaces the first one.
    act(() => controls.setRunnerStatus('loading'));
    expect(row('Python').textContent).toContain('Loading Python');
    act(() => controls.setRunnerStatus('error', 'Python took too long to start'));
    expect(row('Python').textContent).toContain('Python did not load (Python took too long to start)');
    expect(row('Python').textContent).not.toContain('could not be downloaded');
  });

  it('shows a Python load failure with a working Retry', async () => {
    const { controls } = await renderSetup({ runnerStatus: 'error' });
    expect(row('Python').textContent).toContain('Python did not load');
    const before = controls.calls.preload;
    controls.handlers.preload = async () => { controls.setRunnerStatus('ready'); };

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flush();
    expect(controls.calls.preload).toBe(before + 1);
    expect(row('Python').textContent).toContain('Python is ready');
  });

  it('checks Firebase once, reports an outage, and retries on request', async () => {
    const { controls } = await renderSetup({ cloud: false });
    expect(controls.calls.cloud).toBe(1);
    expect(row('Cloud').textContent).toContain('Firebase is not reachable right now. You can still practice');

    controls.setCloud(true);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flush();
    expect(controls.calls.cloud).toBe(2);
    expect(row('Cloud').textContent).toContain('Firebase is reachable');
  });

  it('reports that Firebase is reachable without promising that the cloud model will answer', async () => {
    await renderSetup();
    const text = row('Cloud').textContent ?? '';
    expect(text).toContain('Firebase is reachable');
    expect(text).toContain('does not test the model itself');
    expect(text).not.toMatch(/Gemini is reachable|Gemini is ready|will answer/);

    cleanup();
    await renderSetup({ onDevice: 'unsupported' });
    const needed = row('Cloud').textContent ?? '';
    expect(needed).toContain('Firebase is reachable');
    expect(needed).toContain('the interviewer runs on cloud Gemini');
    expect(needed).not.toMatch(/Gemini is reachable|Gemini is ready|will answer/);
  });

  it('shows the offline message, makes no cloud call, and re-checks when the network returns', async () => {
    const { controls } = await renderSetup({ online: false });
    expect(row('Cloud').textContent).toContain("You're offline. You can still practice; the full report is generated when you're back online.");
    expect(controls.calls.cloud).toBe(0);

    act(() => controls.setOnline(true));
    await flush();
    expect(controls.calls.cloud).toBe(1);
    expect(row('Cloud').textContent).toContain('Firebase is reachable');
  });

  it('does not take an answer from before the network dropped as the state after it came back', async () => {
    const before = deferred<boolean>();
    const after = deferred<boolean>();
    const answers = [before, after];
    const { controls } = await renderSetup({}, (c) => {
      c.handlers.cloud = () => (answers.shift() ?? after).promise;
    });
    expect(controls.calls.cloud).toBe(1);

    act(() => controls.setOnline(false));
    act(() => controls.setOnline(true));
    await flush();
    // The first check was cut off by the outage; the question is asked again.
    expect(controls.calls.cloud).toBe(2);

    before.resolve(false);
    await flush();
    expect(row('Cloud').textContent).toContain('Checking the connection to Firebase');

    after.resolve(true);
    await flush();
    expect(row('Cloud').textContent).toContain('Firebase is reachable');
  });

  it('stops waiting for a check that never answers, and offers Retry', async () => {
    vi.useFakeTimers();
    try {
      const { controls } = await renderSetup({}, (c) => {
        c.handlers.cloud = () => new Promise<boolean>(() => {});
      });
      expect(row('Cloud').textContent).toContain('Checking the connection to Firebase');

      await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
      expect(row('Cloud').textContent).toContain('Firebase is not reachable right now');

      controls.handlers.cloud = async () => true;
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await flush();
      expect(controls.calls.cloud).toBe(2);
      expect(row('Cloud').textContent).toContain('Firebase is reachable');
    } finally {
      vi.useRealTimers();
    }
  });

  it('believes a late answer when nothing newer was asked', async () => {
    vi.useFakeTimers();
    try {
      const slow = deferred<boolean>();
      await renderSetup({}, (c) => { c.handlers.cloud = () => slow.promise; });
      await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
      expect(row('Cloud').textContent).toContain('Firebase is not reachable right now');

      slow.resolve(true);
      await flush();
      expect(row('Cloud').textContent).toContain('Firebase is reachable');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not promise offline practice when the interviewer itself needs the cloud', async () => {
    await renderSetup({ online: false, onDevice: 'unsupported' });
    expect(row('Cloud').textContent).toContain('without an on-device model the interviewer needs the cloud');
    expect(row('Cloud').textContent).not.toContain('You can still practice');
  });
});
