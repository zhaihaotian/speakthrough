import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ROUTING, REMOTE_CONFIG_KEY } from '@/contracts';
import type { RoutingPolicy } from '@/contracts';
import { FETCH_INTERVAL_DEV_MS, FETCH_INTERVAL_PROD_MS } from './routingStore';
import { harness, settle } from './testHarness';

describe('routing', () => {
  const override = { tasks: { polishEnglish: { mode: 'ONLY_IN_CLOUD' } }, cloudTimeoutMs: 20_000 };
  const overridden: RoutingPolicy = {
    ...DEFAULT_ROUTING,
    tasks: { ...DEFAULT_ROUTING.tasks, polishEnglish: { mode: 'ONLY_IN_CLOUD' } },
    cloudTimeoutMs: 20_000,
  };

  it('is the bundled default before init, and the same object on every call', () => {
    const { backend } = harness();
    expect(backend.routing()).toEqual(DEFAULT_ROUTING);
    expect(backend.routing()).toBe(backend.routing());
    expect(backend.routing()).not.toBe(DEFAULT_ROUTING);
  });

  it('starts from the config an earlier visit activated', async () => {
    const { backend, port } = harness();
    port.cachedValue = JSON.stringify(override);
    const seen: RoutingPolicy[] = [];
    backend.onRouting((policy) => seen.push(policy));

    backend.init();
    expect(backend.routing()).toEqual(DEFAULT_ROUTING);
    await settle();

    expect(backend.routing()).toEqual(overridden);
    expect(seen).toEqual([overridden]);
    expect(port.calls).toContain(`remoteConfig.cached:${REMOTE_CONFIG_KEY}`);
  });

  it('keeps the defaults when the saved config cannot be read', async () => {
    const { backend, port } = harness();
    port.cachedValue = new Error('storage blocked');
    backend.init();
    await settle();
    expect(backend.routing()).toEqual(DEFAULT_ROUTING);
  });

  it('refreshRouting fetches, validates and applies the remote value', async () => {
    const { backend, port } = harness();
    backend.init();
    port.serverValue = JSON.stringify(override);
    const cb = vi.fn();
    backend.onRouting(cb);

    await backend.refreshRouting();

    expect(backend.routing()).toEqual(overridden);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(backend.routing());
  });

  it('uses a short fetch interval in development and one hour in production', async () => {
    const dev = harness({ dev: true });
    dev.backend.init();
    await dev.backend.refreshRouting();
    expect(dev.port.fetchOptions[0]?.minimumFetchIntervalMs).toBe(FETCH_INTERVAL_DEV_MS);
    expect(FETCH_INTERVAL_DEV_MS).toBeLessThanOrEqual(60_000);

    const prod = harness({ dev: false });
    prod.backend.init();
    await prod.backend.refreshRouting();
    expect(prod.port.fetchOptions[0]?.minimumFetchIntervalMs).toBe(FETCH_INTERVAL_PROD_MS);
    expect(FETCH_INTERVAL_PROD_MS).toBe(3_600_000);
  });

  it('never rejects and keeps the current policy when the fetch fails', async () => {
    const { backend, port, log } = harness();
    backend.init();
    port.serverValue = JSON.stringify(override);
    await backend.refreshRouting();
    const before = backend.routing();

    port.serverValue = new Error('network down');
    await expect(backend.refreshRouting()).resolves.toBeUndefined();

    expect(backend.routing()).toBe(before);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('resolves without touching the SDK before init', async () => {
    const { backend, port } = harness();
    await expect(backend.refreshRouting()).resolves.toBeUndefined();
    expect(port.calls).toEqual([]);
    expect(backend.routing()).toEqual(DEFAULT_ROUTING);
  });

  it('keeps only the valid fields of a partly invalid remote value, and says which were refused', async () => {
    const { backend, port, log } = harness();
    backend.init();
    port.serverValue = JSON.stringify({
      tasks: { reviewCode: { mode: 'ONLY_ON_DEVICE' } },
      cloudModelChain: ['not-a-model'],
      onDeviceTimeoutMs: 5_000,
    });

    await backend.refreshRouting();

    expect(backend.routing()).toEqual({ ...DEFAULT_ROUTING, onDeviceTimeoutMs: 5_000 });
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(String(log.warn.mock.calls[0]?.[0])).toContain('tasks.reviewCode.mode, cloudModelChain');
  });

  it('applies the v0.3 brain, hearing and floor fields, and refuses an out-of-order floor by name', async () => {
    const { backend, port, log } = harness();
    backend.init();
    port.serverValue = JSON.stringify({
      brain: { cloudDeadlineMs: 3000, recentLines: 12 },
      hearing: { padMs: 200 },
      floor: { addressedMs: 5000 },
    });

    await backend.refreshRouting();

    expect(backend.routing()).toEqual({
      ...DEFAULT_ROUTING,
      brain: { ...DEFAULT_ROUTING.brain, cloudDeadlineMs: 3000, recentLines: 12 },
      hearing: { ...DEFAULT_ROUTING.hearing, padMs: 200 },
    });
    expect(String(log.warn.mock.calls[0]?.[0])).toContain('floor.addressedMs');
  });

  it('falls back to the defaults for a remote value that is not JSON', async () => {
    const { backend, port } = harness();
    backend.init();
    port.serverValue = 'PREFER_ON_DEVICE';
    await backend.refreshRouting();
    expect(backend.routing()).toEqual(DEFAULT_ROUTING);
  });

  it('notifies only when the policy really changes, and keeps the same object otherwise', async () => {
    const { backend, port } = harness();
    backend.init();
    port.serverValue = JSON.stringify(override);
    const cb = vi.fn();
    backend.onRouting(cb);

    await backend.refreshRouting();
    const first = backend.routing();
    await backend.refreshRouting();
    await backend.refreshRouting();

    expect(cb).toHaveBeenCalledTimes(1);
    expect(backend.routing()).toBe(first);
  });

  it('returns to the defaults when the remote parameter is removed', async () => {
    const { backend, port } = harness();
    backend.init();
    port.serverValue = JSON.stringify(override);
    await backend.refreshRouting();
    const cb = vi.fn();
    backend.onRouting(cb);

    port.serverValue = '';
    await backend.refreshRouting();

    expect(backend.routing()).toEqual(DEFAULT_ROUTING);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('fetches after init even if refreshRouting was first called too early', async () => {
    const { backend, port } = harness();
    await backend.refreshRouting();
    await backend.refreshRouting();

    backend.init();
    port.serverValue = JSON.stringify(override);
    await backend.refreshRouting();

    expect(backend.routing()).toEqual(overridden);
  });

  it('does not ask the server while offline, and catches up when the connection returns', async () => {
    const h = harness();
    h.backend.init();
    await settle();
    h.port.calls.length = 0;
    h.port.serverValue = JSON.stringify(override);
    h.online.value = false;

    await h.backend.refreshRouting();
    await h.backend.refreshRouting();
    expect(h.port.calls).toEqual([]);
    expect(h.backend.routing()).toEqual(DEFAULT_ROUTING);
    expect(h.onlineListeners()).toBe(1);

    h.online.value = true;
    h.goOnline();
    await settle();

    expect(h.backend.routing()).toEqual(overridden);
    expect(h.onlineListeners()).toBe(0);
  });

  it('tries a failed fetch again when the connection returns', async () => {
    const h = harness();
    h.backend.init();
    h.port.serverValue = new Error('network down');
    await h.backend.refreshRouting();
    expect(h.onlineListeners()).toBe(1);

    h.port.serverValue = JSON.stringify(override);
    h.goOnline();
    await settle();

    expect(h.backend.routing()).toEqual(overridden);
    expect(h.onlineListeners()).toBe(0);
  });

  it('shares one fetch between overlapping refreshes', async () => {
    const { backend, port } = harness();
    backend.init();
    await settle();
    port.calls.length = 0;
    await Promise.all([backend.refreshRouting(), backend.refreshRouting(), backend.refreshRouting()]);
    expect(port.calls.filter((c) => c.startsWith('remoteConfig.fetch'))).toHaveLength(1);

    await backend.refreshRouting();
    expect(port.calls.filter((c) => c.startsWith('remoteConfig.fetch'))).toHaveLength(2);
  });

  it('does not let a slow saved config overwrite a fresh fetch', async () => {
    const { backend, port } = harness();
    let releaseCached: (value: string) => void = () => {};
    port.remoteConfig.cached = () => new Promise<string>((resolve) => { releaseCached = resolve; });
    port.serverValue = JSON.stringify(override);

    backend.init();
    await backend.refreshRouting();
    releaseCached(JSON.stringify({ cloudTimeoutMs: 99_000 }));
    await settle();

    expect(backend.routing()).toEqual(overridden);
  });

  it('stops notifying after unsubscribe, and one broken subscriber does not block the rest', async () => {
    const { backend, port, log } = harness();
    backend.init();
    const gone = vi.fn();
    const stays = vi.fn();
    backend.onRouting(() => { throw new Error('boom'); });
    const off = backend.onRouting(gone);
    backend.onRouting(stays);
    off();

    port.serverValue = JSON.stringify(override);
    await backend.refreshRouting();

    expect(gone).not.toHaveBeenCalled();
    expect(stays).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledTimes(1);
  });
});
