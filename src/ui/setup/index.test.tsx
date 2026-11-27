// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { deferred, HIDDEN_MARK, makeProblem } from './fakeServices';
import { flush, renderSetup } from './renderSetup';

afterEach(cleanup);

const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' });
const windows = makeProblem({ id: 'longest-window', title: 'Longest Window', difficulty: 'medium', topics: ['strings', 'sliding window'] });

describe('SetupScreen: the cards', () => {
  it('shows Requirements, Speech engine and Pick a problem, and no other options', async () => {
    await renderSetup();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['1Requirements', '2Speech engine', '3Pick a problem']);
    const rows = [...document.querySelectorAll('.ready-title')].map((el) => el.textContent);
    expect(rows).toEqual(['Gemini Nano in Chrome', 'Microphone', 'Python', 'Connection to Gemini']);
    // No format, strictness, run, voice, headphones, demo or consent options any more.
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/Strict|Collaborative|headphones|Demo mode|Cloud mode|browser voice|Practice \(no time limit\)/i);
  });

  it('makes no privacy promise anywhere on the screen', async () => {
    await renderSetup({ settings: { lastProblemId: 'two-sum' } });
    expect(document.body.textContent).not.toMatch(/never leaves|never sent|never uploaded|stays on this (device|computer)|heard on this computer/i);
  });
});

describe('SetupScreen: starting', () => {
  it('keeps Start disabled until a problem is chosen, then starts with the problem and the engine', async () => {
    const { onStart, services } = await renderSetup({ problems: [makeProblem(), windows] });

    expect(startButton().disabled).toBe(true);
    expect(screen.getByText('Waiting for: a problem.')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: /Longest Window/ }));
    expect(startButton().disabled).toBe(false);
    expect(services.settings().lastProblemId).toBe('longest-window');
    expect(screen.getByText('· heard by Gemini Nano', { exact: false })).toBeTruthy();

    fireEvent.click(startButton());
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledWith(windows, 'nano');
  });

  it('waits for every requirement, and names what is missing', async () => {
    await renderSetup({
      onDevice: 'downloadable', permissions: { microphone: 'prompt' }, runnerStatus: 'loading', cloud: false,
      settings: { lastProblemId: 'two-sum', speechEngine: null },
    }, (c) => { c.handlers.preload = () => new Promise<void>(() => {}); });
    expect(startButton().disabled).toBe(true);
    expect(screen.getByText('Waiting for: Gemini Nano, the microphone, Python, the connection to Gemini and a speech engine.')).toBeTruthy();
  });

  it('cannot be double-fired, and keeps showing Starting… until the interview is live', async () => {
    const { onStart } = await renderSetup({ settings: { lastProblemId: 'two-sum' } });
    const live = deferred<void>();
    onStart.mockImplementation(() => live.promise);
    const button = startButton();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('Starting…');
    live.resolve();
    await flush();
    expect(startButton().disabled).toBe(false);
  });

  it('says what happened when starting fails, and lets the user try again', async () => {
    const { onStart } = await renderSetup({ settings: { lastProblemId: 'two-sum' } });
    onStart.mockImplementationOnce(() => Promise.reject(new Error('the microphone is busy')));
    fireEvent.click(startButton());
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('The interview could not start (the microphone is busy)');
    expect(startButton().disabled).toBe(false);

    onStart.mockImplementationOnce(() => { throw new Error('no session'); });
    fireEvent.click(startButton());
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('The interview could not start (no session)');
    expect(startButton().disabled).toBe(false);
  });

  it('remembers the last problem, including one of the user’s own once the archive has loaded', async () => {
    const mine = makeProblem({ id: 'own-islands', title: 'Count Islands', source: 'pasted' });
    await renderSetup({ ownProblems: [mine], settings: { lastProblemId: 'own-islands' } });
    expect(startButton().disabled).toBe(false);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Count Islands/ }).checked).toBe(true);
    expect(screen.getByText('Your problems')).toBeTruthy();
  });

  it('does not start with a remembered problem that no longer exists', async () => {
    await renderSetup({ settings: { lastProblemId: 'deleted-long-ago' } });
    expect(startButton().disabled).toBe(true);
  });
});

describe('SetupScreen: hidden notes never reach the page', () => {
  it('renders nothing from problem.hidden, in any tab', async () => {
    const mine = makeProblem({ id: 'own-islands', title: 'Count Islands', source: 'generated' });
    await renderSetup({ problems: [makeProblem(), windows], ownProblems: [mine], settings: { lastProblemId: 'two-sum' } });

    expect(screen.getByRole('radio', { name: /Two Sum/ })).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(HIDDEN_MARK);
    for (const tab of ['Paste your own', 'Generate a new one', 'Problem bank']) {
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      expect(document.body.innerHTML).not.toContain(HIDDEN_MARK);
    }
    // The statement is not shown before the interview either: only title and difficulty.
    expect(document.body.textContent).not.toContain('return the indices');
  });
});

describe('SetupScreen: header', () => {
  it('shows the product line, opens History, and offers Google sign-in to a guest', async () => {
    const { onHistory, controls } = await renderSetup();
    expect(screen.getByText('Practice coding interviews out loud, in English, with an AI interviewer.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(onHistory).toHaveBeenCalledTimes(1);

    expect(screen.getByText('Practicing as a guest')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google to sync your history' }));
    await flush();
    expect(controls.calls.signIn).toBe(1);
    expect(screen.getByText('Signed in as Ada')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await flush();
    expect(screen.getByText('Practicing as a guest')).toBeTruthy();
  });

  it('explains a failed sign-in and keeps the guest state', async () => {
    const { controls } = await renderSetup();
    controls.handlers.signInWithGoogle = async () => { throw new Error('The popup was closed'); };
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google to sync your history' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toBe('Sign-in did not finish: The popup was closed. You can keep practicing as a guest and try again later.');
    expect(screen.getByText('Practicing as a guest')).toBeTruthy();
  });

  it('passes on the backend’s own plain sentence about sign-in without wrapping it in another one', async () => {
    const { controls } = await renderSetup();
    controls.handlers.signInWithGoogle = async () => { throw new Error('Google sign-in is not turned on for this app yet (auth/operation-not-allowed)'); };
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google to sync your history' }));
    await flush();
    // The SDK code is there for telling cases apart, not for the user to read.
    expect(screen.getByRole('alert').textContent).toBe('Google sign-in is not turned on for this app yet. You can keep practicing as a guest and try again later.');
  });

  it('stays quiet when the user closes the sign-in window, and explains a blocked one', async () => {
    const { controls } = await renderSetup();
    controls.handlers.signInWithGoogle = async () => { throw new Error('Firebase: Error (auth/popup-closed-by-user).'); };
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google to sync your history' }));
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();

    controls.handlers.signInWithGoogle = async () => { throw new Error('Firebase: Error (auth/popup-blocked).'); };
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google to sync your history' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('Allow pop-ups for this page');
  });

  it('says plainly when sign-out fails, without wrapping the backend’s sentence in another one', async () => {
    const { controls } = await renderSetup({ user: { uid: 'google-1', anonymous: false, name: 'Ada' } });
    controls.handlers.signOut = async () => { throw new Error('Sign-out failed (auth/internal-error)'); };
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toBe('Sign-out failed. Try again.');
    expect(screen.getByText('Signed in as Ada')).toBeTruthy();

    controls.handlers.signOut = async () => { throw new Error('Sign-out failed (auth/network-request-failed)'); };
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toBe('Sign-out needs a connection, and the network did not answer. Try again when you are back online.');
  });

  it('treats a missing user as a guest', async () => {
    await renderSetup({ user: null });
    expect(screen.getByText('Practicing as a guest')).toBeTruthy();
  });
});
