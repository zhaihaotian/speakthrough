// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../fakeServices';
import { flush, renderSetup } from '../renderSetup';

afterEach(cleanup);

const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' });
const row = (title: string) => {
  const item = screen.getByText(title).closest('li');
  if (!item) throw new Error(`no checklist row titled ${title}`);
  return item;
};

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

  it('A23: Chinese help is ready with no download where Gemini Nano takes audio', async () => {
    const { controls } = await renderSetup({ onDeviceAudio: 'available' });
    expect(row('Chinese help').textContent).toContain('Chinese help: ready (heard on this device; its text goes to Gemini in the cloud)');
    expect(row('Chinese help').querySelector('button')).toBeNull();
    // A click anywhere on Setup starts no download here.
    fireEvent.click(screen.getByRole('heading', { name: 'How the interviewer runs' }));
    expect(controls.calls.zhWarmUp).toBe(0);
    expect(controls.calls.zhInstall).toBe(0);
  });

  it('A23: elsewhere the first click on Setup warms up the Translator path, with progress and no install button', async () => {
    const { controls } = await renderSetup({ onDeviceAudio: 'unavailable' });
    expect(row('Chinese help').textContent).toContain('after your first click on this page');
    expect(row('Chinese help').querySelector('button')).toBeNull();
    expect(screen.queryByRole('button', { name: /Install Chinese help/ })).toBeNull();
    expect(row('Chinese help').textContent).not.toContain('optional');

    fireEvent.click(screen.getByRole('heading', { name: 'How the interviewer runs' }));
    fireEvent.click(screen.getByRole('radio', { name: /Practice/ }));
    expect(controls.calls.zhWarmUp).toBe(1);

    act(() => controls.setZhReadiness({ state: 'downloading', fraction: 0.5 }));
    expect(screen.getByRole('progressbar', { name: 'Chinese help download' }).getAttribute('aria-valuenow')).toBe('50');
    expect(row('Chinese help').textContent).toContain('50%');

    act(() => controls.setZhReadiness({ state: 'ready' }));
    expect(row('Chinese help').textContent).toContain('Chinese help: ready (heard and translated on this device; its text goes to Gemini in the cloud)');
    expect(controls.calls.zhInstall).toBe(0);
  });

  it('A23: downloading Gemini Nano from Setup does not start the Translator path; audio is asked again once the model is there', async () => {
    const download = deferred<void>();
    const { controls } = await renderSetup({ onDevice: 'downloadable', onDeviceAudio: 'downloadable' }, (c) => {
      c.handlers.download = () => download.promise;
    });
    expect(row('Chinese help').textContent).toContain('after your first click on this page');

    fireEvent.click(screen.getByRole('button', { name: 'Download (about 4 GB, one time)' }));
    expect(controls.calls.download).toBe(1);
    expect(controls.calls.zhWarmUp).toBe(0);
    // Other clicks while the model downloads do not start it either.
    fireEvent.click(screen.getByRole('heading', { name: 'How the interviewer runs' }));
    expect(controls.calls.zhWarmUp).toBe(0);

    controls.handlers.onDeviceAudio = async () => 'available';
    controls.setOnDevice('available');
    download.resolve();
    await flush();
    await flush();
    expect(row('Chinese help').textContent).toContain('Chinese help: ready (heard on this device; its text goes to Gemini in the cloud)');
    fireEvent.click(screen.getByRole('heading', { name: 'How the interviewer runs' }));
    expect(controls.calls.zhWarmUp).toBe(0);
  });

  it('starts the Translator path on the next click when the model download fails', async () => {
    const { controls } = await renderSetup({ onDevice: 'downloadable', onDeviceAudio: 'downloadable' }, (c) => {
      c.handlers.download = async () => { throw new Error('Not enough disk space'); };
    });
    fireEvent.click(screen.getByRole('button', { name: 'Download (about 4 GB, one time)' }));
    await flush();
    expect(controls.calls.zhWarmUp).toBe(0);
    fireEvent.click(screen.getByRole('heading', { name: 'How the interviewer runs' }));
    expect(controls.calls.zhWarmUp).toBe(1);
  });

  it('treats Chinese help as optional when the browser cannot offer it', async () => {
    await renderSetup({
      onDeviceAudio: 'unavailable',
      zhReadiness: { state: 'unavailable', reason: 'no translator in this browser' },
      settings: { lastProblemId: 'two-sum' },
    });
    expect(row('Chinese help').textContent).toContain('not available in this browser');
    expect(row('Chinese help').textContent).toContain('(no translator in this browser)');
    expect(startButton().disabled).toBe(false);
  });

  it('treats a failed audio check as no audio model', async () => {
    const { controls } = await renderSetup({}, (c) => {
      c.handlers.onDeviceAudio = async () => { throw new Error('boom'); };
    });
    expect(row('Chinese help').textContent).toContain('after your first click on this page');
    fireEvent.click(screen.getByRole('heading', { name: 'How the interviewer runs' }));
    expect(controls.calls.zhWarmUp).toBe(1);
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
      const { controls } = await renderSetup({}, (c) => { c.handlers.onDeviceAudio = () => new Promise(() => {}); });
      expect(row('Chinese help').textContent).toContain('Checking Chinese help…');
      // No download while it is unknown whether one is needed at all.
      fireEvent.click(screen.getByRole('heading', { name: 'How the interviewer runs' }));
      expect(controls.calls.zhWarmUp).toBe(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
      expect(row('Chinese help').textContent).toContain('after your first click on this page');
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
    // Wave 11: the interviewer's replies always need the cloud, so there is no "you can still practice".
    expect(row('Cloud').textContent).toContain("Firebase is not reachable right now, and cloud Gemini writes the interviewer's replies. Check your connection, then retry.");

    controls.setCloud(true);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flush();
    expect(controls.calls.cloud).toBe(2);
    expect(row('Cloud').textContent).toContain('Firebase is reachable');
  });

  it('reports that Firebase is reachable without promising that the cloud model will answer', async () => {
    await renderSetup({ onDevice: 'available' });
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

    // With the model: the cloud writes the replies. Offline, no built-in replies take over (wave 10, 11).
    cleanup();
    const { controls } = await renderSetup({ onDevice: 'available' });
    expect(row('Cloud').textContent).toContain("Cloud Gemini writes the interviewer's replies");
    act(() => controls.setOnline(false));
    await flush();
    expect(row('Cloud').textContent).toContain("You're offline. Cloud Gemini writes the interviewer's replies, so the interviewer may not answer until you're back online; the full report waits too.");
    expect(row('Cloud').textContent).not.toMatch(/built-in|fixed rules/);
  });

  it('shows the offline message, makes no cloud call, and re-checks when the network returns', async () => {
    const { controls } = await renderSetup({ online: false });
    expect(row('Cloud').textContent).toContain("You're offline. Cloud Gemini writes the interviewer's replies, so the interviewer may not answer until you're back online; the full report waits too.");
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
    expect(row('Cloud').textContent).toContain("You're offline. Cloud Gemini writes the interviewer's replies, so the interviewer may not answer until you're back online; the full report waits too.");
    expect(row('Cloud').textContent).not.toMatch(/You can still practice|fixed rules/);
  });
});
