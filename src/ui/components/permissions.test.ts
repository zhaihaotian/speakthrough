// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { askPermission, browserPermissions, fixedPermissions, watchPermission } from './permissions';
import type { PermissionAnswer, PermissionsLike } from './permissions';

/** One permission whose answer the test changes, as the browser does when the user answers. */
function changing(initial: PermissionAnswer) {
  const listeners = new Set<() => void>();
  const status = {
    state: initial as string,
    addEventListener: (_type: 'change', cb: () => void) => { listeners.add(cb); },
    removeEventListener: (_type: 'change', cb: () => void) => { listeners.delete(cb); },
  };
  const permissions: PermissionsLike = { query: () => Promise.resolve(status) };
  return {
    permissions,
    set(state: PermissionAnswer) {
      status.state = state;
      for (const cb of [...listeners]) cb();
    },
    listeners: () => listeners.size,
  };
}

const settle = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('watchPermission', () => {
  it('reports the answer now and on every change, until stopped', async () => {
    const browser = changing('prompt');
    const seen: PermissionAnswer[] = [];
    const stop = watchPermission(browser.permissions, 'microphone', (p) => seen.push(p));
    expect(seen).toEqual([]);
    await settle();
    expect(seen).toEqual(['prompt']);

    browser.set('granted');
    browser.set('denied');
    expect(seen).toEqual(['prompt', 'granted', 'denied']);

    stop();
    expect(browser.listeners()).toBe(0);
    browser.set('granted');
    expect(seen).toHaveLength(3);
  });

  it('reports nothing and leaves no listener when stopped before the browser answers', async () => {
    const browser = changing('granted');
    const onChange = vi.fn();
    watchPermission(browser.permissions, 'microphone', onChange)();
    await settle();
    expect(onChange).not.toHaveBeenCalled();
    expect(browser.listeners()).toBe(0);
  });

  it('answers unknown when the browser has no Permissions API, rejects the query or throws', async () => {
    const onChange = vi.fn();
    watchPermission(null, 'microphone', onChange);
    const rejecting: PermissionsLike = { query: () => Promise.reject(new TypeError('loopback-network is not a permission name')) };
    const throwing: PermissionsLike = { query: () => { throw new TypeError('not supported'); } };
    watchPermission(rejecting, 'loopback-network', onChange);
    watchPermission(throwing, 'loopback-network', onChange);
    await settle();
    expect(onChange.mock.calls).toEqual([['unknown'], ['unknown'], ['unknown']]);
  });

  it('maps a state it does not know to unknown', async () => {
    const odd: PermissionsLike = {
      query: () => Promise.resolve({ state: 'ask-again-later', addEventListener: () => undefined, removeEventListener: () => undefined }),
    };
    const onChange = vi.fn();
    watchPermission(odd, 'microphone', onChange);
    await settle();
    expect(onChange).toHaveBeenCalledWith('unknown');
  });

  it('finds the browser\'s own Permissions API', () => {
    expect(browserPermissions()).toBe(navigator.permissions);
  });
});

describe('askPermission and fixedPermissions', () => {
  it('asks once, per name, and never throws', async () => {
    const fixed = fixedPermissions({ microphone: 'granted', 'loopback-network': 'denied' });
    expect(await askPermission(fixed, 'microphone')).toBe('granted');
    expect(await askPermission(fixed, 'loopback-network')).toBe('denied');
    expect(await askPermission(fixedPermissions({}), 'microphone')).toBe('unknown');
    expect(await askPermission(null, 'loopback-network')).toBe('unknown');
    expect(await askPermission({ query: () => { throw new TypeError('no'); } }, 'loopback-network')).toBe('unknown');
  });
});
