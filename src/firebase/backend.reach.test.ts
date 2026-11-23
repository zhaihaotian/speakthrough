import { describe, expect, it } from 'vitest';
import { createBackendWith } from './backend';
import { FIREBASE_CONFIG } from './config';
import { createFakePort, FakeAuthError } from './fakePort';
import { REACH_TIMEOUT_MS } from './reachability';
import { harness, settle } from './testHarness';

/** An App Check failure as the SDK reports it: a code, a wordy message, sometimes an HTTP status. */
function appCheckError(code: string, message: string, httpStatus?: number): Error {
  return Object.assign(new FakeAuthError(code), { message }, httpStatus === undefined ? {} : { customData: { httpStatus } });
}

describe('cloudReachable', () => {
  it('is true when App Check issues a token', async () => {
    const h = harness();
    h.backend.init();
    await expect(h.backend.cloudReachable()).resolves.toBe(true);
    expect(h.port.calls).toContain('issueAppCheckToken');
    expect(h.log.warn).not.toHaveBeenCalled();
  });

  it('asks App Check only: no model, no sign-in, no Firestore, no Remote Config fetch', async () => {
    const h = harness();
    h.backend.init();
    await settle();
    h.port.calls.length = 0;

    await h.backend.cloudReachable();

    expect(h.port.calls).toEqual(['issueAppCheckToken']);
  });

  it('asks again on every call, so it reports the state right now', async () => {
    const h = harness();
    h.backend.init();
    expect(await h.backend.cloudReachable()).toBe(true);

    h.port.appCheckToken = appCheckError('appCheck/fetch-network-error', 'Failed to fetch');
    expect(await h.backend.cloudReachable()).toBe(false);

    h.port.appCheckToken = 'ok';
    expect(await h.backend.cloudReachable()).toBe(true);
    expect(h.port.calls.filter((c) => c === 'issueAppCheckToken')).toHaveLength(3);
  });

  it('never rejects: false with one console line when App Check refuses', async () => {
    const h = harness();
    h.backend.init();
    h.port.appCheckToken = appCheckError('appCheck/fetch-status-error', 'Fetch server returned an HTTP error status. HTTP status: 403.', 403);

    await expect(h.backend.cloudReachable()).resolves.toBe(false);

    expect(h.log.warn).toHaveBeenCalledTimes(1);
    expect(String(h.log.warn.mock.calls[0]?.[0])).toContain('(appCheck/fetch-status-error, HTTP 403)');
  });

  it('says the same failure once, however often Retry is pressed, and speaks again when it changes', async () => {
    const h = harness();
    h.backend.init();
    h.port.appCheckToken = appCheckError('appCheck/throttled', 'Requests throttled due to previous 403 error.', 403);
    await h.backend.cloudReachable();
    await h.backend.cloudReachable();
    await h.backend.cloudReachable();
    expect(h.log.warn).toHaveBeenCalledTimes(1);

    h.port.appCheckToken = appCheckError('appCheck/recaptcha-error', 'ReCAPTCHA error.');
    await h.backend.cloudReachable();
    expect(h.log.warn).toHaveBeenCalledTimes(2);

    // Worked in between: the next failure is news again.
    h.port.appCheckToken = 'ok';
    await h.backend.cloudReachable();
    h.port.appCheckToken = appCheckError('appCheck/recaptcha-error', 'ReCAPTCHA error.');
    await h.backend.cloudReachable();
    expect(h.log.warn).toHaveBeenCalledTimes(3);
  });

  it('prints the error code only, never the SDK\'s message or the debug token', async () => {
    const h = harness();
    h.backend.init();
    h.port.appCheckToken = appCheckError('appCheck/fetch-parse-error', 'exchange failed for debug-token-for-tests: secret detail');
    await h.backend.cloudReachable();
    h.port.appCheckToken = new Error('no code, but still debug-token-for-tests');
    await h.backend.cloudReachable();

    const printed = JSON.stringify(h.log.warn.mock.calls.map((args) => args.map(String)));
    expect(h.log.warn).toHaveBeenCalledTimes(2);
    expect(printed).not.toContain('debug-token-for-tests');
    expect(printed).not.toContain('secret detail');
    expect(printed).toContain('appCheck/fetch-parse-error');
  });

  it('gives up on a token request that never answers', async () => {
    const h = harness();
    h.backend.init();
    h.port.appCheckToken = 'pending';

    const pending = h.backend.cloudReachable();
    await settle();
    expect(h.timers).toHaveLength(1);
    expect(h.timers[0]?.ms).toBe(REACH_TIMEOUT_MS);
    h.timers[0]?.cb();

    await expect(pending).resolves.toBe(false);
    expect(String(h.log.warn.mock.calls[0]?.[0])).toContain('no answer in time');
  });

  it('can be asked again after a request that never answered', async () => {
    const h = harness();
    h.backend.init();
    h.port.appCheckToken = 'pending';
    const first = h.backend.cloudReachable();
    await settle();
    h.timers[0]?.cb();
    await first;

    h.port.appCheckToken = 'ok';
    await expect(h.backend.cloudReachable()).resolves.toBe(true);
  });

  it('clears its timer when the answer comes in time', async () => {
    const h = harness();
    h.backend.init();
    await h.backend.cloudReachable();
    expect(h.timers).toHaveLength(1);
    expect(h.timers[0]?.cleared).toBe(true);
  });

  it('shares one token request between overlapping checks', async () => {
    const h = harness();
    h.backend.init();
    const answers = await Promise.all([h.backend.cloudReachable(), h.backend.cloudReachable(), h.backend.cloudReachable()]);
    expect(answers).toEqual([true, true, true]);
    expect(h.port.calls.filter((c) => c === 'issueAppCheckToken')).toHaveLength(1);
  });

  it('is false while offline, without asking', async () => {
    const h = harness();
    h.backend.init();
    h.online.value = false;

    await expect(h.backend.cloudReachable()).resolves.toBe(false);

    expect(h.port.calls).not.toContain('issueAppCheckToken');
    expect(h.log.warn).not.toHaveBeenCalled();
    expect(h.timers).toEqual([]);
  });

  it('is false before init, without touching the SDK', async () => {
    const h = harness();
    await expect(h.backend.cloudReachable()).resolves.toBe(false);
    expect(h.port.calls).toEqual([]);
  });

  it('is false when App Check could not start: no token can be issued', async () => {
    const h = harness();
    h.port.failures.startAppCheck = new Error('already-initialized');
    h.backend.init();
    h.log.error.mockClear();

    await expect(h.backend.cloudReachable()).resolves.toBe(false);

    expect(h.port.calls).not.toContain('issueAppCheckToken');
  });

  it('is false, not a rejection, when the adapter throws instead of returning a promise', async () => {
    const h = harness();
    h.backend.init();
    h.port.issueAppCheckToken = () => { throw new Error('App Check has not been started'); };
    await expect(h.backend.cloudReachable()).resolves.toBe(false);
  });

  it('works detached and with the default timers', async () => {
    const port = createFakePort();
    const { init, cloudReachable } = createBackendWith({
      port, config: FIREBASE_CONFIG, appCheck: { debugToken: null, siteKey: 'site-key' }, dev: false,
    });
    init();
    await expect(cloudReachable()).resolves.toBe(true);
  });
});
