// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServicesProvider } from '@/app/context';
import { deferred, fakeServices, HIDDEN_MARK, makeProblem } from './fakeServices';
import { SetupScreen } from './index';
import { flush, renderSetup } from './renderSetup';

afterEach(cleanup);

const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' });
const windows = makeProblem({ id: 'longest-window', title: 'Longest Window', difficulty: 'medium', topics: ['strings', 'sliding window'] });

describe('SetupScreen: starting', () => {
  it('keeps Start disabled until a problem is chosen, then starts with the chosen problem and style', async () => {
    const { onStart, services } = await renderSetup({ problems: [makeProblem(), windows] });

    expect(startButton().disabled).toBe(true);
    expect(screen.getByText('To start: pick a problem.')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: /Longest Window/ }));
    expect(startButton().disabled).toBe(false);
    expect(services.settings().lastProblemId).toBe('longest-window');

    fireEvent.click(startButton());
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledWith(windows, { format: 'google', strictness: 'strict', allowRun: true }, { debug: false });
  });

  it('cannot be double-fired', async () => {
    const { onStart } = await renderSetup({ settings: { lastProblemId: 'two-sum' } });
    const button = startButton();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
  });

  it('releases the button again if the app is still on Setup a few seconds later', async () => {
    vi.useFakeTimers();
    try {
      const { onStart } = await renderSetup({ settings: { lastProblemId: 'two-sum' } });
      const button = startButton();
      fireEvent.click(button);
      expect(button.disabled).toBe(true);
      expect(button.textContent).toBe('Starting…');
      await vi.advanceTimersByTimeAsync(3000);
      await flush();
      expect(button.disabled).toBe(false);
      fireEvent.click(startButton());
      expect(onStart).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says what happened when starting throws, and lets the user try again', async () => {
    const { onStart } = await renderSetup({ settings: { lastProblemId: 'two-sum' } });
    onStart.mockImplementationOnce(() => { throw new Error('the microphone is busy'); });
    fireEvent.click(startButton());
    expect(screen.getByRole('alert').textContent).toContain('The interview could not start (the microphone is busy)');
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

  it('passes demo mode through to the interview', async () => {
    const { onStart } = await renderSetup({ settings: { lastProblemId: 'two-sum', debug: true } });
    expect(screen.getByText('demo mode on')).toBeTruthy();
    fireEvent.click(startButton());
    expect(onStart.mock.calls[0]?.[2]).toEqual({ debug: true });
  });
});

describe('SetupScreen: cloud mode (Hybrid without an on-device model)', () => {
  const hybrid = () => screen.getByRole<HTMLInputElement>('radio', { name: 'Hybrid' });
  const privacy = () => screen.getByRole('region', { name: 'Privacy in this mode' }).textContent ?? '';

  it('tells the truth about where words go in each mode', async () => {
    const cloud = await renderSetup({ onDevice: 'unavailable', settings: { cloudModeAccepted: true } });
    expect(privacy()).toContain('Cloud mode');
    expect(privacy()).toContain('are sent to Gemini in the cloud');
    cloud.view.unmount();

    const priv = await renderSetup({ onDevice: 'available', settings: { interviewMode: 'private', cloudModeAccepted: true } });
    expect(privacy()).toContain('Private mode');
    // Wave 5 decision 7: the sentence now starts "Until your code passes every hidden test, …".
    expect(privacy()).toContain("the interviewer's replies come from built-in rules");
    expect(privacy()).not.toContain('sent to Gemini in the cloud, which writes');
    priv.view.unmount();

    await renderSetup({ onDevice: 'available' });
    expect(privacy()).toContain('Hybrid mode');
    expect(privacy()).toContain('your code and your test results are sent to Gemini in the cloud');
  });

  it('withdraws an earlier cloud agreement once the on-device model is available', async () => {
    const { services } = await renderSetup({ onDevice: 'available', settings: { cloudModeAccepted: true } });
    expect(services.settings().cloudModeAccepted).toBe(false);
    // Hybrid itself stays chosen: with the model here it needs no cloud-mode consent.
    expect(hybrid().checked).toBe(true);
  });

  it('keeps the agreement on a laptop that still has no on-device model', async () => {
    const { services } = await renderSetup({ onDevice: 'unsupported', settings: { cloudModeAccepted: true, lastProblemId: 'two-sum' } });
    expect(services.settings().cloudModeAccepted).toBe(true);
    expect(startButton().disabled).toBe(false);
  });

  it('asks again for Hybrid when the model went away since it was chosen', async () => {
    // Chosen while the model was here, so no cloud consent was given: that choice did not mean "send my words".
    const { services } = await renderSetup({ onDevice: 'unavailable', settings: { cloudModeAccepted: false, lastProblemId: 'two-sum' } });
    expect(hybrid().checked).toBe(false);
    expect(startButton().disabled).toBe(true);
    expect(screen.getByText('Choose how the interviewer runs.')).toBeTruthy();
    fireEvent.click(hybrid());
    expect(services.settings()).toMatchObject({ interviewMode: 'hybrid', cloudModeAccepted: true });
    expect(startButton().disabled).toBe(false);
  });

  it('does not start in cloud mode on an old agreement before it knows whether this laptop has the model', async () => {
    // Agreed on an earlier visit, when the model was still downloading. Now it may well be there:
    // until the probe has answered, Start stays off.
    const probe = deferred<'available'>();
    const { onStart, services } = await renderSetup(
      { lastKnownOnDevice: 'not_responding', onDevice: 'available', settings: { cloudModeAccepted: true, lastProblemId: 'two-sum' } },
      (c) => { c.handlers.refreshOnDevice = () => probe.promise; },
    );

    expect(privacy()).toContain('Checking');
    expect(privacy()).not.toContain('Cloud mode');
    expect(startButton().disabled).toBe(true);
    fireEvent.click(startButton());
    expect(onStart).not.toHaveBeenCalled();

    probe.resolve('available');
    await flush();
    expect(privacy()).toContain('Hybrid mode');
    expect(services.settings().cloudModeAccepted).toBe(false);
    expect(startButton().disabled).toBe(false);
  });

  it('still starts in cloud mode on an old agreement once the probe says there is no model', async () => {
    const probe = deferred<'unavailable'>();
    await renderSetup(
      { lastKnownOnDevice: 'not_responding', onDevice: 'unavailable', settings: { cloudModeAccepted: true, lastProblemId: 'two-sum' } },
      (c) => { c.handlers.refreshOnDevice = () => probe.promise; },
    );
    expect(startButton().disabled).toBe(true);
    probe.resolve('unavailable');
    await flush();
    expect(privacy()).toContain('Cloud mode');
    expect(startButton().disabled).toBe(false);
  });

  it('does not make a returning visitor wait again for a model check that already answered', async () => {
    const fake = fakeServices({ onDevice: 'not_responding', settings: { interviewMode: 'hybrid', cloudModeAccepted: true, lastProblemId: 'two-sum' } });
    const open = () => render(
      <ServicesProvider services={fake.services}>
        <SetupScreen onStart={vi.fn()} onHistory={vi.fn()} />
      </ServicesProvider>,
    );
    const firstVisit = open();
    await flush();
    expect(startButton().disabled).toBe(false);
    firstVisit.unmount();

    // Back from an interview. The re-check hangs this time (the browser's own check can take
    // seconds to give up), but what the app learned before still stands.
    fake.controls.handlers.refreshOnDevice = () => new Promise(() => {});
    open();
    await flush();
    expect(privacy()).toContain('Cloud mode');
    expect(startButton().disabled).toBe(false);
  });

  it('offers Hybrid as a way to start now while the model is only downloadable', async () => {
    const { services } = await renderSetup({ onDevice: 'downloadable', settings: { interviewMode: null, lastProblemId: 'two-sum' } });
    expect(startButton().disabled).toBe(true);
    expect(screen.getByRole('radio', { name: 'Hybrid' }).closest('label')?.textContent)
      .toMatch(/until it is ready, what I say and type will be sent to Gemini in the cloud/);
    fireEvent.click(hybrid());
    expect(services.settings().cloudModeAccepted).toBe(true);
    expect(startButton().disabled).toBe(false);
  });
});

describe('SetupScreen: interviewer settings are persisted', () => {
  it('saves every control through updateSettings', async () => {
    const { services, controls } = await renderSetup();
    const style = screen.getByRole('region', { name: 'Interviewer' });

    fireEvent.click(within(style).getByRole('radio', { name: /Practice/ }));
    fireEvent.click(within(style).getByRole('radio', { name: /Collaborative/ }));
    fireEvent.click(within(style).getByRole('checkbox', { name: /Let me run code/ }));
    fireEvent.click(within(style).getByRole('radio', { name: /Instant browser voice/ }));
    fireEvent.click(within(style).getByRole('checkbox', { name: /I'm wearing headphones/ }));
    fireEvent.click(within(style).getByText('More'));
    fireEvent.click(within(style).getByRole('checkbox', { name: /Demo mode: show the interviewer's notes and checklist/ }));

    expect(services.settings()).toMatchObject({
      style: { format: 'practice', strictness: 'collaborative', allowRun: false },
      voice: 'browser',
      headphones: true,
      debug: true,
    });
    expect(controls.calls.updateSettings).toHaveLength(6);
    expect(controls.calls.updateSettings[0]).toEqual({ style: { format: 'practice', strictness: 'strict', allowRun: true } });
  });

  it('shows the stored choices when the screen opens', async () => {
    await renderSetup({
      settings: { style: { format: 'practice', strictness: 'collaborative', allowRun: false }, voice: 'browser', headphones: true },
    });
    const checked = (name: RegExp, role: 'radio' | 'checkbox') => screen.getByRole<HTMLInputElement>(role, { name }).checked;
    expect(checked(/Practice/, 'radio')).toBe(true);
    expect(checked(/Collaborative/, 'radio')).toBe(true);
    expect(checked(/Let me run code/, 'checkbox')).toBe(false);
    expect(checked(/Instant browser voice/, 'radio')).toBe(true);
    expect(checked(/I'm wearing headphones/, 'checkbox')).toBe(true);
  });

  it('starts a stored format it does not offer as the default one', async () => {
    const { onStart } = await renderSetup({
      settings: { lastProblemId: 'two-sum', style: { format: 'meta', strictness: 'strict', allowRun: true } },
    });
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Google style/ }).checked).toBe(true);
    fireEvent.click(startButton());
    expect(onStart.mock.calls[0]?.[1].format).toBe('google');
  });
});

describe('SetupScreen: hidden notes never reach the page', () => {
  it('renders nothing from problem.hidden, in any tab, even in demo mode', async () => {
    const mine = makeProblem({ id: 'own-islands', title: 'Count Islands', source: 'generated' });
    await renderSetup({ problems: [makeProblem(), windows], ownProblems: [mine], settings: { debug: true, lastProblemId: 'two-sum' } });

    expect(screen.getByRole('radio', { name: /Two Sum/ })).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(HIDDEN_MARK);
    for (const tab of ['Paste your own', 'Generate a new one', 'Problem bank']) {
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      expect(document.body.innerHTML).not.toContain(HIDDEN_MARK);
    }
    // The statement is not shown before the interview either: only title, difficulty and topics.
    expect(document.body.textContent).not.toContain('return the indices');
  });
});

describe('SetupScreen: header', () => {
  it('shows the product line, opens History, and offers Google sign-in to a guest', async () => {
    const { onHistory, controls } = await renderSetup({ settings: { interviewMode: 'private' } });
    expect(screen.getByText('Practice coding interviews out loud, in English, with an AI interviewer that lives on your laptop.')).toBeTruthy();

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

  it('only says the interviewer lives on the laptop when that is true', async () => {
    const claim = /lives on your laptop/;
    const onDevice = await renderSetup({ onDevice: 'available', settings: { interviewMode: 'private' } });
    expect(screen.getByRole('banner').textContent).toMatch(claim);
    onDevice.view.unmount();

    // Hybrid: the replies are written in the cloud.
    const hybrid = await renderSetup({ onDevice: 'available', settings: { interviewMode: 'hybrid' } });
    expect(screen.getByRole('banner').textContent).not.toMatch(claim);
    hybrid.view.unmount();

    // No model in this browser: the interviewer runs in the cloud, so the line must not say otherwise.
    const cloudOnly = await renderSetup({ onDevice: 'unsupported' });
    expect(screen.getByRole('banner').textContent).not.toMatch(claim);
    expect(screen.getByRole('banner').textContent).toContain('Practice coding interviews out loud, in English, with an AI interviewer.');
    cloudOnly.view.unmount();

    // Before a mode is chosen the page recommends Hybrid, so the line makes no claim yet.
    const unchosen = await renderSetup({ onDevice: 'available', settings: { interviewMode: null } });
    expect(screen.getByRole('banner').textContent).not.toMatch(claim);
    unchosen.view.unmount();

    // The model can be downloaded but is not here yet: not true today either.
    await renderSetup({ onDevice: 'downloadable', settings: { interviewMode: null } });
    expect(screen.getByRole('banner').textContent).not.toMatch(claim);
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
