import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import { createBackendWith } from './backend';
import { FIREBASE_CONFIG } from './config';
import { createFakePort } from './fakePort';
import { ANON, harness, settle, summary } from './testHarness';

describe('init', () => {
  it('starts the app, then App Check, then AI, before anything else', () => {
    const { backend, port } = harness();
    backend.init();
    expect(port.calls.slice(0, 3)).toEqual(['startApp', 'startAppCheck', 'startAi']);
    expect(port.config).toEqual(FIREBASE_CONFIG);
    expect(port.appCheck).toEqual({ debugToken: 'debug-token-for-tests', siteKey: 'site-key' });
  });

  it('hands out the AI instance the SDK returned', () => {
    const { backend, port } = harness();
    backend.init();
    expect(backend.ai()).toBe(port.ai);
  });

  it('is idempotent', async () => {
    const { backend, port } = harness();
    backend.init();
    await settle();
    const calls = [...port.calls];
    backend.init();
    backend.init();
    await settle();
    expect(port.calls).toEqual(calls);
    expect(port.userListenerCount()).toBe(1);
  });

  it('refuses ai() before init', () => {
    expect(() => harness().backend.ai()).toThrow(/init\(\)/);
  });

  it('keeps going when App Check cannot start, so the on-device path still has an AI instance', () => {
    const { backend, port, log } = harness();
    port.failures.startAppCheck = new Error('already-initialized');
    expect(() => backend.init()).not.toThrow();
    expect(backend.ai()).toBe(port.ai);
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('throws when the app itself cannot start, and can be retried', () => {
    const { backend, port } = harness();
    port.failures.startApp = new Error('duplicate-app');
    expect(() => backend.init()).toThrow('duplicate-app');
    expect(() => backend.ai()).toThrow();

    delete port.failures.startApp;
    backend.init();
    expect(backend.ai()).toBe(port.ai);
  });

  it('stays unstarted when the AI instance cannot be created, and a second init finishes the job once', async () => {
    const { backend, port } = harness();
    port.failures.startAi = new Error('ai module failed');
    expect(() => backend.init()).toThrow('ai module failed');

    // Half-started is not started: nothing may act as if Firebase were up.
    expect(() => backend.ai()).toThrow();
    expect(await backend.cloudReachable()).toBe(false);
    await backend.signInAnonymously();
    await backend.refreshRouting();
    expect(port.calls.filter((c) => !c.startsWith('start'))).toEqual([]);
    expect(port.userListenerCount()).toBe(0);

    delete port.failures.startAi;
    backend.init();
    backend.init();
    await settle();

    expect(backend.ai()).toBe(port.ai);
    expect(port.userListenerCount()).toBe(1);
    expect(await backend.cloudReachable()).toBe(true);
  });

  it('survives an auth SDK that cannot start', async () => {
    const { backend, port, log } = harness();
    port.failures.onUser = new Error('auth unavailable');
    expect(() => backend.init()).not.toThrow();
    await settle();
    expect(backend.user()).toBeNull();
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('never logs the App Check debug token', async () => {
    const { backend, port, log } = harness();
    port.failures.startAppCheck = new Error('boom');
    port.serverValue = new Error('offline');
    backend.init();
    await backend.refreshRouting();
    const printed = JSON.stringify([...log.warn.mock.calls, ...log.error.mock.calls].map((args) => args.map(String)));
    expect(printed).not.toContain('debug-token-for-tests');
  });
});

describe('defaults', () => {
  it('works with only the port, config and App Check setup supplied', async () => {
    const port = createFakePort();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const backend = createBackendWith({
      port, config: FIREBASE_CONFIG, appCheck: { debugToken: null, siteKey: 'site-key' }, dev: false,
    });
    backend.init();
    port.failures.signInAnonymously = new Error('offline');
    await backend.signInAnonymously();
    port.emitUser(ANON);
    await backend.saveSummary(summary('s1'));

    expect((await backend.listSummaries()).map((s) => s.id)).toEqual(['s1']);
    expect(port.appCheck?.debugToken).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('exposes methods that work when passed around detached', async () => {
    const { backend, port } = harness();
    const { init, user, onUser, routing, onRouting, signInAnonymously, listSummaries } = backend;
    init();
    const cb = vi.fn();
    onUser(cb);
    onRouting(() => {});
    await signInAnonymously();
    expect(user()).toEqual(ANON);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(routing()).toEqual(DEFAULT_ROUTING);
    expect(await listSummaries()).toEqual([]);
    expect(port.calls).toContain('auth.signInAnonymously');
  });
});
