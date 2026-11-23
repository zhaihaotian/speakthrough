// @vitest-environment happy-dom
// Attempts to break the screen: double clicks, answers that arrive after the screen is gone,
// bad data from storage, the network going away and coming back.
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Problem } from '@/contracts';
import { deferred, makeProblem } from './fakeServices';
import { flush, renderSetup } from './renderSetup';

afterEach(cleanup);

const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' });
const PASTED = 'Given a grid of 0s and 1s, count the groups of connected 1s. Two cells connect when they share a side.';
const written = (overrides: Partial<Problem> = {}) => makeProblem({ id: 'model-made-id', title: 'Count Islands', topics: ['graphs'], difficulty: 'medium', ...overrides });

function paste(text = PASTED) {
  fireEvent.click(screen.getByRole('tab', { name: 'Paste your own' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Paste a problem statement' }), { target: { value: text } });
}

describe('Setup: double clicks', () => {
  it('fires each one-shot action once', async () => {
    const { controls } = await renderSetup({
      runnerStatus: 'error',
      speech: { supported: true, onDevice: 'downloadable' },
      zh: { speech: 'downloadable', translator: 'downloadable' },
      ownProblems: [makeProblem({ id: 'own-islands', title: 'Count Islands', source: 'pasted' })],
    });
    const hold = deferred<never>();
    controls.handlers.speechInstall = () => hold.promise;
    controls.handlers.zhInstall = () => hold.promise;
    controls.handlers.preload = () => hold.promise;
    controls.handlers.signInWithGoogle = () => hold.promise;
    controls.handlers.deleteProblem = () => hold.promise;
    const preloadsBefore = controls.calls.preload;

    const twice = (name: string | RegExp) => {
      const button = screen.getByRole('button', { name });
      fireEvent.click(button);
      fireEvent.click(button);
    };
    twice('Install the English speech pack');
    twice('Install Chinese help');
    twice('Retry');
    twice('Sign in with Google to sync your history');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Count Islands' }));
    twice('Remove');
    await flush();

    expect(controls.calls.speechInstall).toBe(1);
    expect(controls.calls.zhInstall).toBe(1);
    expect(controls.calls.preload).toBe(preloadsBefore + 1);
    expect(controls.calls.signIn).toBe(1);
    expect(controls.calls.deleted).toEqual(['own-islands']);
  });
});

describe('Setup: answers that arrive after the screen is gone', () => {
  it('finishes quietly, and still warms up a model whose download completed', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { controls, view, services } = await renderSetup({
      onDevice: 'downloadable',
      speech: { supported: true, onDevice: 'downloadable' },
      zh: { speech: 'downloadable', translator: 'downloadable' },
    });
    const download = deferred<void>();
    const speech = deferred<boolean>();
    const zh = deferred<void>();
    const writing = deferred<Problem>();
    controls.handlers.download = () => download.promise;
    controls.handlers.speechInstall = () => speech.promise;
    controls.handlers.zhInstall = () => zh.promise;
    controls.handlers.generate = () => writing.promise;

    fireEvent.click(screen.getByRole('button', { name: 'Download (about 4 GB, one time)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Install the English speech pack' }));
    fireEvent.click(screen.getByRole('button', { name: 'Install Chinese help' }));
    paste();
    fireEvent.click(screen.getByRole('button', { name: 'Prepare this problem' }));
    await flush();

    view.unmount();
    controls.setOnDevice('available');
    download.resolve();
    speech.resolve(true);
    zh.reject(new Error('the tab is closing'));
    writing.resolve(written());
    await flush();

    // The download belongs to the browser, not to the screen: the app learns the model is there.
    expect(services.onDevice()).toBe('available');
    expect(controls.calls.warmUp).toBe(1);
    // The half-made problem is dropped: nothing checked, nothing saved, nothing selected.
    expect(controls.calls.validate).toHaveLength(0);
    expect(controls.calls.saved).toHaveLength(0);
    expect(services.settings().lastProblemId).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('Setup: bad data from this browser’s storage', () => {
  it('lists what is usable and ignores the rest', async () => {
    const good = makeProblem({ id: 'own-islands', title: 'Count Islands', source: 'pasted' });
    await renderSetup({}, (c) => {
      c.handlers.listProblems = async () => [null, 'text', { id: 'x' }, { ...good, hidden: null }, good] as unknown as Problem[];
    });
    expect(screen.getByRole('radio', { name: /Count Islands/ })).toBeTruthy();
    expect(screen.getAllByRole('radio').filter((el) => el.closest('.problem-row'))).toHaveLength(2);
  });

  it('survives saved topics that are not words, and offers only real ones in the topic menu', async () => {
    const odd = makeProblem({ id: 'own-odd', title: 'Odd Topics', source: 'pasted' });
    await renderSetup({}, (c) => {
      c.handlers.listProblems = async () => [{ ...odd, topics: [null, 3, '  ', 'grids'] }] as unknown as Problem[];
    });
    expect(screen.getByRole('radio', { name: /Odd Topics/ })).toBeTruthy();
    const menu = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Topic' });
    expect([...menu.options].map((o) => o.value)).toEqual(['', 'arrays', 'grids', 'hash map']);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show topics' }));
    expect(screen.getByRole('radio', { name: /Odd Topics/ }).closest('label')?.textContent).toBe('Odd TopicsEasygridspasted');
  });

  it('treats an answer that is not a list as no saved problems', async () => {
    await renderSetup({}, (c) => { c.handlers.listProblems = async () => ({ length: 3 }) as unknown as Problem[]; });
    expect(screen.queryByText('Your problems')).toBeNull();
    expect(screen.getByRole('radio', { name: /Two Sum/ })).toBeTruthy();
  });

  it('does not start a remembered problem of the user’s own before storage has answered', async () => {
    const mine = makeProblem({ id: 'own-islands', title: 'Count Islands', source: 'pasted' });
    const listing = deferred<Problem[]>();
    const { onStart } = await renderSetup({ settings: { lastProblemId: 'own-islands' } }, (c) => { c.handlers.listProblems = () => listing.promise; });
    expect(startButton().disabled).toBe(true);
    expect(screen.getByText('Loading your saved problems…')).toBeTruthy();
    fireEvent.click(startButton());
    expect(onStart).not.toHaveBeenCalled();

    listing.resolve([mine]);
    await flush();
    fireEvent.click(startButton());
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart.mock.calls[0]?.[0]).toBe(mine);
  });
});

describe('Setup: pasted text', () => {
  it('refuses blank and oversized text before any cloud call, and says why', async () => {
    const { controls } = await renderSetup();
    paste(' \n '.repeat(400));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Prepare this problem' }).disabled).toBe(true);

    fireEvent.change(screen.getByRole('textbox', { name: 'Paste a problem statement' }), { target: { value: 'x'.repeat(12001) } });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Prepare this problem' }).disabled).toBe(true);
    expect(screen.getByText('That is 12,001 characters. Keep it under 12,000.')).toBeTruthy();
    const form = screen.getByRole('textbox', { name: 'Paste a problem statement' }).closest('form');
    if (!form) throw new Error('no form');
    fireEvent.submit(form);
    await flush();
    expect(controls.calls.generate).toHaveLength(0);
  });

  it('gives two problems with the same title different ids, and keeps both', async () => {
    const { controls, services } = await renderSetup();
    controls.handlers.generate = async () => written();
    for (let round = 0; round < 2; round += 1) {
      paste();
      fireEvent.click(screen.getByRole('button', { name: 'Prepare this problem' }));
      await flush();
    }
    expect(controls.calls.saved.map((p) => p.id)).toEqual(['own-count-islands', 'own-count-islands-2']);
    expect(services.settings().lastProblemId).toBe('own-count-islands-2');
    expect(screen.getAllByRole('radio', { name: /Count Islands/ })).toHaveLength(2);
  });
});

describe('Setup: the network going away and coming back', () => {
  it('switches the cloud-only forms off and on again, and keeps what was typed', async () => {
    const { controls } = await renderSetup();
    paste();
    const submit = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Prepare this problem' });
    expect(submit().disabled).toBe(false);

    act(() => controls.setOnline(false));
    expect(submit().disabled).toBe(true);
    act(() => controls.setOnline(true));
    await flush();
    expect(submit().disabled).toBe(false);
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Paste a problem statement' }).value).toBe(PASTED);
  });

  it('explains a job that was started online and lost the network on the way', async () => {
    const { controls } = await renderSetup();
    controls.handlers.generate = async () => { controls.setOnline(false); throw new Error('Failed to fetch'); };
    paste();
    fireEvent.click(screen.getByRole('button', { name: 'Prepare this problem' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('The cloud model could not write this problem (Failed to fetch)');
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Paste a problem statement' }).value).toBe(PASTED);
  });
});
