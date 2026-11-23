import { describe, expect, it, vi } from 'vitest';
import { FakeAuthError } from './fakePort';
import { ANON, GOOGLE, harness, settle, signedIn, summary } from './testHarness';
import type { Harness } from './testHarness';

describe('user', () => {
  it('is null until the SDK reports one, then follows it', async () => {
    const { backend, port } = harness();
    const seen: unknown[] = [];
    backend.onUser((user) => seen.push(user));
    backend.init();
    expect(backend.user()).toBeNull();

    port.emitUser(ANON);
    expect(backend.user()).toEqual(ANON);
    port.emitUser(null);
    expect(backend.user()).toBeNull();

    expect(seen).toEqual([ANON, null]);
  });

  it('returns the same object until the user changes, and stays quiet on a repeat', () => {
    const { backend, port } = harness();
    backend.init();
    const cb = vi.fn();
    backend.onUser(cb);

    port.emitUser({ ...ANON });
    const first = backend.user();
    port.emitUser({ ...ANON });

    expect(backend.user()).toBe(first);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('stops notifying after unsubscribe', () => {
    const { backend, port } = harness();
    backend.init();
    const cb = vi.fn();
    backend.onUser(cb)();
    port.emitUser(ANON);
    expect(cb).not.toHaveBeenCalled();
  });
});

describe('signInAnonymously', () => {
  it('creates a guest account when nobody is signed in', async () => {
    const { backend, port } = harness();
    backend.init();
    await backend.signInAnonymously();
    expect(port.calls).toContain('auth.signInAnonymously');
    expect(backend.user()).toEqual(ANON);
  });

  it('leaves a restored Google session alone', async () => {
    const { backend, port } = harness();
    backend.init();
    // The SDK is still restoring the saved user when the app asks for a guest account.
    const release = port.holdReady();
    const pending = backend.signInAnonymously();
    await settle();
    expect(port.calls).not.toContain('auth.signInAnonymously');

    port.emitUser(GOOGLE);
    release();
    await pending;

    expect(port.calls).not.toContain('auth.signInAnonymously');
    expect(backend.user()).toEqual(GOOGLE);
  });

  it('reuses a restored guest account', async () => {
    const { backend, port } = harness();
    backend.init();
    port.user = ANON;
    await backend.signInAnonymously();
    expect(port.calls).not.toContain('auth.signInAnonymously');
    expect(backend.user()).toEqual(ANON);
  });

  it('never rejects: offline simply leaves user() null', async () => {
    const { backend, port, log } = harness();
    backend.init();
    port.failures.signInAnonymously = new FakeAuthError('auth/network-request-failed');

    await expect(backend.signInAnonymously()).resolves.toBeUndefined();

    expect(backend.user()).toBeNull();
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(String(log.warn.mock.calls[0]?.[0])).toContain('auth/network-request-failed');
  });

  it('tries again when the connection comes back, then stops listening', async () => {
    const h = harness();
    h.backend.init();
    h.port.failures.signInAnonymously = new FakeAuthError('auth/network-request-failed');
    await h.backend.signInAnonymously();
    expect(h.onlineListeners()).toBe(1);

    // Still failing: stays armed, without stacking listeners.
    h.goOnline();
    await settle();
    expect(h.onlineListeners()).toBe(1);

    delete h.port.failures.signInAnonymously;
    h.goOnline();
    await settle();

    expect(h.backend.user()).toEqual(ANON);
    expect(h.onlineListeners()).toBe(0);
  });

  it('does not ask the server while offline, and signs in when the connection returns', async () => {
    const h = harness();
    h.backend.init();
    h.online.value = false;

    await h.backend.signInAnonymously();
    expect(h.port.calls).not.toContain('auth.signInAnonymously');
    expect(h.backend.user()).toBeNull();

    h.online.value = true;
    h.goOnline();
    await settle();

    expect(h.backend.user()).toEqual(ANON);
    expect(h.onlineListeners()).toBe(0);
  });

  it('restores a saved user while offline without needing the network', async () => {
    const h = harness();
    h.backend.init();
    h.online.value = false;
    h.port.user = GOOGLE;

    await h.backend.signInAnonymously();

    expect(h.backend.user()).toEqual(GOOGLE);
    expect(h.onlineListeners()).toBe(0);
    expect(h.log.warn).not.toHaveBeenCalled();
  });

  it('does not listen for the connection when the first attempt works', async () => {
    const h = harness();
    h.backend.init();
    await h.backend.signInAnonymously();
    expect(h.onlineListeners()).toBe(0);
  });

  it('makes one attempt for overlapping calls', async () => {
    const { backend, port } = harness();
    backend.init();
    await Promise.all([backend.signInAnonymously(), backend.signInAnonymously()]);
    expect(port.calls.filter((c) => c === 'auth.signInAnonymously')).toHaveLength(1);
  });

  it('can be called again after an attempt that failed before it could even start', async () => {
    const { backend, port } = harness();
    backend.init();
    const ready = port.auth.ready;
    port.auth.ready = () => { throw new Error('auth module failed to load'); };
    await expect(backend.signInAnonymously()).resolves.toBeUndefined();
    expect(backend.user()).toBeNull();

    port.auth.ready = ready;
    await backend.signInAnonymously();
    expect(backend.user()).toEqual(ANON);
  });

  it('signs in after init even if it was first called too early', async () => {
    const { backend } = harness();
    await backend.signInAnonymously();
    backend.init();
    await backend.signInAnonymously();
    expect(backend.user()).toEqual(ANON);
  });

  it('resolves without touching the SDK before init', async () => {
    const { backend, port } = harness();
    await expect(backend.signInAnonymously()).resolves.toBeUndefined();
    expect(port.calls).toEqual([]);
  });
});

describe('signInWithGoogle', () => {
  it('upgrades the guest account by linking, so the uid and its history are kept', async () => {
    const h = await signedIn(ANON);
    const cb = vi.fn();
    h.backend.onUser(cb);

    await h.backend.signInWithGoogle();

    expect(h.port.calls).toEqual(['auth.linkWithGoogle']);
    expect(h.backend.user()).toEqual({ uid: 'anon-1', anonymous: false, name: 'Ada Lovelace' });
    // Linking fires no auth-state event in the SDK; subscribers still hear about it.
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(h.backend.user());
  });

  it('signs in directly when there is no guest account', async () => {
    const h = harness();
    h.backend.init();
    await h.backend.signInWithGoogle();
    expect(h.port.calls).toContain('auth.signInWithGoogle');
    expect(h.port.calls).not.toContain('auth.linkWithGoogle');
    expect(h.backend.user()).toEqual(GOOGLE);
  });

  it('does nothing when already signed in with Google', async () => {
    const h = await signedIn(GOOGLE);
    await h.backend.signInWithGoogle();
    expect(h.port.calls).toEqual([]);
    expect(h.backend.user()).toEqual(GOOGLE);
  });

  it('waits for the saved session before deciding between linking and signing in', async () => {
    const h = harness();
    h.backend.init();
    const release = h.port.holdReady();
    const pending = h.backend.signInWithGoogle();
    await settle();
    expect(h.port.calls).not.toContain('auth.signInWithGoogle');

    h.port.emitUser(ANON);
    release();
    await pending;

    expect(h.port.calls).toContain('auth.linkWithGoogle');
    expect(h.port.calls).not.toContain('auth.signInWithGoogle');
  });

  it.each(['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled'])(
    'treats a closed popup (%s) as "never mind": no error, still a guest',
    async (code) => {
      const h = await signedIn(ANON);
      h.port.google = new FakeAuthError(code);
      await expect(h.backend.signInWithGoogle()).resolves.toBeUndefined();
      expect(h.backend.user()).toEqual(ANON);
    },
  );

  it.each([
    ['auth/popup-blocked', 'The browser blocked the sign-in window (auth/popup-blocked)'],
    ['auth/network-request-failed', 'The sign-in service could not be reached (auth/network-request-failed)'],
    ['auth/operation-not-allowed', 'Google sign-in is not turned on for this app yet (auth/operation-not-allowed)'],
    ['auth/unauthorized-domain', 'Google sign-in is not set up for this web address yet (auth/unauthorized-domain)'],
    ['auth/configuration-not-found', 'Sign-in is not turned on for this app yet (auth/configuration-not-found)'],
    ['auth/admin-restricted-operation', 'Sign-in is not turned on for this app yet (auth/admin-restricted-operation)'],
    ['auth/internal-error', 'Google sign-in did not complete (auth/internal-error)'],
  ])('rejects with a plain reason for %s and keeps the guest account', async (code, message) => {
    const h = await signedIn(ANON);
    const failure = new FakeAuthError(code);
    h.port.google = failure;

    const error = await h.backend.signInWithGoogle().then(() => null, (err: unknown) => err);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(message);
    expect((error as Error).cause).toBe(failure);
    expect(h.backend.user()).toEqual(ANON);
  });

  it('words its failures so the Setup screen can tell blocked pop-ups and network trouble apart', async () => {
    // src/ui/setup matches on the message text (it has no Firebase import): these are its patterns.
    const messageFor = async (code: string): Promise<string> => {
      const h = await signedIn(ANON);
      h.port.google = new FakeAuthError(code);
      return h.backend.signInWithGoogle().then(() => '', (err: unknown) => (err as Error).message);
    };
    expect(await messageFor('auth/popup-blocked')).toMatch(/popup-blocked/i);
    expect(await messageFor('auth/network-request-failed')).toMatch(/network/i);
    for (const code of ['auth/operation-not-allowed', 'auth/configuration-not-found', 'auth/admin-restricted-operation']) {
      // Not a pop-up problem and not the network: Setup shows these with its general wording.
      expect(await messageFor(code)).not.toMatch(/popup-closed|cancelled-popup|user-cancel|popup-blocked|network/i);
    }
  });

  it('rejects with a plain reason when the failure carries no SDK code', async () => {
    const h = await signedIn(ANON);
    h.port.google = new Error('something odd');
    await expect(h.backend.signInWithGoogle()).rejects.toThrow(/^Google sign-in did not complete$/);
  });

  it('can be tried again after a failure', async () => {
    const h = await signedIn(ANON);
    h.port.google = new FakeAuthError('auth/popup-blocked');
    await expect(h.backend.signInWithGoogle()).rejects.toThrow();

    h.port.google = GOOGLE;
    await h.backend.signInWithGoogle();
    expect(h.backend.user()?.anonymous).toBe(false);
  });

  it('opens one popup for a double click', async () => {
    const h = await signedIn(ANON);
    await Promise.all([h.backend.signInWithGoogle(), h.backend.signInWithGoogle()]);
    expect(h.port.calls.filter((c) => c === 'auth.linkWithGoogle')).toHaveLength(1);
  });

  it('rejects before init', async () => {
    await expect(harness().backend.signInWithGoogle()).rejects.toThrow(/not available/);
  });

  describe('when the Google account already exists', () => {
    async function existingAccount(): Promise<Harness> {
      const h = await signedIn(ANON);
      await h.backend.saveSummary(summary('guest-1', 1_000_000));
      await h.backend.saveSummary(summary('guest-2', 2_000_000));
      h.port.docs.set('google-1/older', { ...summary('older', 500_000) });
      h.port.google = new FakeAuthError('auth/credential-already-in-use');
      h.port.existingGoogleUser = GOOGLE;
      h.port.calls.length = 0;
      return h;
    }

    it('switches to it and brings this device\'s guest history along', async () => {
      const h = await existingAccount();

      await h.backend.signInWithGoogle();

      expect(h.backend.user()).toEqual(GOOGLE);
      expect(h.port.calls).toEqual([
        'auth.linkWithGoogle',
        'store.listSummaries:anon-1:default',
        'auth.signInWithLinkError',
        'store.setProfile:google-1',
        'store.setSummary:google-1/guest-2',
        'store.setSummary:google-1/guest-1',
      ]);
      // The guest's own copies are left where they were; only the owner can ever read them.
      expect(h.port.docs.has('anon-1/guest-1')).toBe(true);
      expect((await h.backend.listSummaries()).map((s) => s.id)).toEqual(['guest-2', 'guest-1', 'older']);
    });

    it('rejects and stays a guest when the switch itself fails', async () => {
      const h = await existingAccount();
      h.port.existingGoogleUser = null;

      await expect(h.backend.signInWithGoogle()).rejects.toThrow(/did not complete/);

      expect(h.backend.user()).toEqual(ANON);
      expect(h.port.calls.some((c) => c.startsWith('store.setSummary'))).toBe(false);
    });
  });
});

describe('signOut', () => {
  it('signs out and tells subscribers', async () => {
    const h = await signedIn(GOOGLE);
    const cb = vi.fn();
    h.backend.onUser(cb);
    await h.backend.signOut();
    expect(h.backend.user()).toBeNull();
    expect(cb).toHaveBeenCalledWith(null);
  });

  it('cancels a queued guest sign-in, so going online does not sign the user back in', async () => {
    const h = harness();
    h.backend.init();
    h.port.failures.signInAnonymously = new FakeAuthError('auth/network-request-failed');
    await h.backend.signInAnonymously();
    expect(h.onlineListeners()).toBe(1);

    await h.backend.signOut();
    delete h.port.failures.signInAnonymously;
    h.goOnline();
    await settle();

    expect(h.onlineListeners()).toBe(0);
    expect(h.backend.user()).toBeNull();
  });

  it('rejects with a plain message when the SDK fails, and keeps the user', async () => {
    const h = await signedIn(GOOGLE);
    h.port.failures.signOut = new Error('storage error');
    await expect(h.backend.signOut()).rejects.toThrow('Sign-out failed (storage error)');
    expect(h.backend.user()).toEqual(GOOGLE);
  });

  it('resolves without touching the SDK before init', async () => {
    const { backend, port } = harness();
    await expect(backend.signOut()).resolves.toBeUndefined();
    expect(port.calls).toEqual([]);
  });
});
