// The state the first real run hit: Authentication is not turned on in the Firebase project, so
// every sign-in is refused. The app must stay quiet about it and keep working, and still try
// for real when the user asks to sign in.

import { describe, expect, it } from 'vitest';
import { FakeAuthError } from './fakePort';
import { ANON, GOOGLE, harness, settle } from './testHarness';
import type { Harness } from './testHarness';

const requests = (h: Harness, call = 'auth.signInAnonymously'): number => h.port.calls.filter((c) => c === call).length;
const lines = (h: Harness): string[] => h.log.warn.mock.calls.map((args) => String(args[0]));

/** A started backend whose first guest sign-in was refused with `code`. */
async function refused(code = 'auth/configuration-not-found'): Promise<Harness> {
  const h = harness();
  h.backend.init();
  h.port.failures.signInAnonymously = new FakeAuthError(code);
  await h.backend.signInAnonymously();
  return h;
}

describe.each([
  'auth/configuration-not-found', 'auth/operation-not-allowed', 'auth/admin-restricted-operation',
])('guest sign-in refused by the project (%s)', (code) => {
  it('never rejects, leaves user() null and says so in one console line', async () => {
    const h = harness();
    h.backend.init();
    h.port.failures.signInAnonymously = new FakeAuthError(code);

    await expect(h.backend.signInAnonymously()).resolves.toBeUndefined();

    expect(h.backend.user()).toBeNull();
    expect(lines(h)).toHaveLength(1);
    expect(lines(h)[0]).toContain(code);
    expect(h.log.error).not.toHaveBeenCalled();
  });

  it('does not wait for the connection to try again: coming back online sends nothing', async () => {
    const h = await refused(code);
    expect(h.onlineListeners()).toBe(0);

    h.goOnline();
    h.goOnline();
    await settle();

    expect(requests(h)).toBe(1);
    expect(lines(h)).toHaveLength(1);
  });

  it('sends no further request and prints nothing more, however often the app asks again', async () => {
    const h = await refused(code);

    for (let i = 0; i < 5; i += 1) await h.backend.signInAnonymously();

    expect(requests(h)).toBe(1);
    expect(lines(h)).toHaveLength(1);
  });
});

describe('after the project refused guest sign-in', () => {
  it('the rest of the backend keeps working without a user', async () => {
    const h = await refused();
    h.port.serverValue = JSON.stringify({ cloudTimeoutMs: 20_000 });

    await h.backend.refreshRouting();
    await h.backend.saveSummary({
      id: 's1', problemId: 'p', problemTitle: 'T', startedAt: 1_795_000_000_000, durationSec: 60,
      scores: { clarify: 2, solve: 2, code: 2, verify: 2, communicate: 2 }, hintsUsed: 0,
      hybrid: { onDevice: 1, cloud: 0, avgOnDeviceMs: 500 }, source: 'local',
    });
    await h.backend.deleteSummary('s1');

    expect(h.backend.routing().cloudTimeoutMs).toBe(20_000);
    expect(await h.backend.listSummaries()).toEqual([]);
    expect(await h.backend.cloudReachable()).toBe(true);
    expect(h.port.calls.some((c) => c.startsWith('store.'))).toBe(false);
    expect(lines(h)).toHaveLength(1);
  });

  it('still picks up a user who is signed in some other way (another tab, a restored session)', async () => {
    const h = await refused();
    h.port.user = GOOGLE;

    await h.backend.signInAnonymously();

    expect(h.backend.user()).toEqual(GOOGLE);
    expect(requests(h)).toBe(1);
  });

  it('cancels a retry that an earlier network failure had queued', async () => {
    const h = harness();
    h.backend.init();
    h.port.failures.signInAnonymously = new FakeAuthError('auth/network-request-failed');
    await h.backend.signInAnonymously();
    expect(h.onlineListeners()).toBe(1);

    h.port.failures.signInAnonymously = new FakeAuthError('auth/configuration-not-found');
    h.goOnline();
    await settle();

    expect(h.onlineListeners()).toBe(0);
    h.goOnline();
    await settle();
    expect(requests(h)).toBe(2);
  });

  describe('when the user asks to sign in with Google', () => {
    it('really tries, and signs in when sign-in has been turned on meanwhile', async () => {
      const h = await refused();
      delete h.port.failures.signInAnonymously;

      await h.backend.signInWithGoogle();

      expect(requests(h, 'auth.signInWithGoogle')).toBe(1);
      expect(h.backend.user()).toEqual(GOOGLE);
      // Signed in: no guest account is created on the side.
      await settle();
      expect(requests(h)).toBe(1);
    });

    it('rejects with a plain reason while sign-in is still off, without piling up console lines', async () => {
      const h = await refused();
      h.port.google = new FakeAuthError('auth/configuration-not-found');

      await expect(h.backend.signInWithGoogle()).rejects.toThrow(
        /^Sign-in is not turned on for this app yet \(auth\/configuration-not-found\)$/,
      );
      await settle();

      expect(h.backend.user()).toBeNull();
      // The guest account got its fresh try (one request), was refused again, and said nothing new.
      expect(requests(h)).toBe(2);
      expect(lines(h)).toHaveLength(2);
      expect(lines(h)[1]).toContain('Google sign-in failed');
      expect(h.onlineListeners()).toBe(0);
    });

    it('goes quiet again after that try: no request until the next time the user asks', async () => {
      const h = await refused();
      h.port.google = new FakeAuthError('auth/configuration-not-found');
      await h.backend.signInWithGoogle().catch(() => {});
      await settle();

      await h.backend.signInAnonymously();
      h.goOnline();
      await settle();
      expect(requests(h)).toBe(2);

      await h.backend.signInWithGoogle().catch(() => {});
      await settle();
      expect(requests(h)).toBe(3);
    });

    it('gives the guest account another try when the user closes the Google window', async () => {
      const h = await refused();
      delete h.port.failures.signInAnonymously;
      h.port.google = new FakeAuthError('auth/popup-closed-by-user');

      await expect(h.backend.signInWithGoogle()).resolves.toBeUndefined();
      await settle();

      expect(requests(h)).toBe(2);
      expect(h.backend.user()).toEqual(ANON);
      expect(lines(h)).toHaveLength(1);
    });

    it('does not start a guest sign-in on the side when guest sign-in was never refused', async () => {
      const h = harness();
      h.backend.init();
      h.port.google = new FakeAuthError('auth/popup-closed-by-user');

      await h.backend.signInWithGoogle();
      await settle();

      expect(requests(h)).toBe(0);
      expect(h.backend.user()).toBeNull();
    });
  });

  it('an explicit sign-out clears the state: a later closed Google window does not create a guest account', async () => {
    const h = await refused();
    delete h.port.failures.signInAnonymously;
    await h.backend.signOut();
    h.port.google = new FakeAuthError('auth/popup-closed-by-user');

    await h.backend.signInWithGoogle();
    await settle();

    expect(requests(h)).toBe(1);
    expect(h.backend.user()).toBeNull();
  });
});

describe('guest sign-in with no connection', () => {
  it('prints the same reason once, however many times the connection flaps', async () => {
    const h = harness();
    h.backend.init();
    h.port.failures.signInAnonymously = new FakeAuthError('auth/network-request-failed');
    await h.backend.signInAnonymously();

    for (let i = 0; i < 4; i += 1) {
      h.goOnline();
      await settle();
    }

    // One request per reconnect is the point of the retry; one line is enough to explain it.
    expect(requests(h)).toBe(5);
    expect(lines(h)).toHaveLength(1);
    expect(h.onlineListeners()).toBe(1);
  });

  it('speaks again when the reason changes, and when it fails again after having worked', async () => {
    const h = harness();
    h.backend.init();
    h.online.value = false;
    await h.backend.signInAnonymously();
    expect(lines(h)).toHaveLength(1);

    h.online.value = true;
    h.port.failures.signInAnonymously = new FakeAuthError('auth/network-request-failed');
    h.goOnline();
    await settle();
    expect(lines(h)).toHaveLength(2);

    delete h.port.failures.signInAnonymously;
    h.goOnline();
    await settle();
    expect(h.backend.user()).toEqual(ANON);

    await h.backend.signOut();
    h.port.failures.signInAnonymously = new FakeAuthError('auth/network-request-failed');
    await h.backend.signInAnonymously();
    expect(lines(h)).toHaveLength(3);
  });

  it('speaks again after a Google sign-in and sign-out in between', async () => {
    const h = harness();
    h.backend.init();
    h.port.failures.signInAnonymously = new FakeAuthError('auth/network-request-failed');
    await h.backend.signInAnonymously();
    expect(lines(h)).toHaveLength(1);

    await h.backend.signInWithGoogle();
    expect(h.backend.user()).toEqual(GOOGLE);
    // Signed in: the queued guest retry is dropped, so reconnecting does not start one.
    expect(h.onlineListeners()).toBe(0);

    await h.backend.signOut();
    await h.backend.signInAnonymously();
    expect(lines(h)).toHaveLength(2);
  });
});
