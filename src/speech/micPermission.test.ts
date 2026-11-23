import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryMicPermission, watchMicPermission } from './micPermission';
import type { MicPermission, PermissionStatusLike } from './micPermission';
import { flushMicrotasks } from './testing/fakeClock';
import { FakePermission } from './testing/fakePermission';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('queryMicPermission', () => {
  it('asks the Permissions API about the microphone', async () => {
    const status = new FakePermission('prompt');
    const query = vi.fn(() => Promise.resolve(status));
    vi.stubGlobal('navigator', { permissions: { query } });
    expect(await queryMicPermission()).toBe(status);
    expect(query).toHaveBeenCalledWith({ name: 'microphone' });
  });

  it('answers null when the browser has no Permissions API', async () => {
    vi.stubGlobal('navigator', {});
    expect(await queryMicPermission()).toBeNull();
    vi.stubGlobal('navigator', undefined);
    expect(await queryMicPermission()).toBeNull();
  });

  it('answers null when the browser does not know the microphone permission', async () => {
    vi.stubGlobal('navigator', { permissions: { query: () => Promise.reject(new TypeError('not a valid permission name')) } });
    expect(await queryMicPermission()).toBeNull();
    vi.stubGlobal('navigator', { permissions: { query: () => { throw new TypeError('not a valid permission name'); } } });
    expect(await queryMicPermission()).toBeNull();
  });
});

describe('watchMicPermission', () => {
  function setup(status: PermissionStatusLike | null = new FakePermission('prompt')) {
    const changes: MicPermission[] = [];
    const query = vi.fn(() => Promise.resolve(status));
    const watch = watchMicPermission(query, (state) => { changes.push(state); });
    return { changes, query, watch };
  }

  it('reports unknown until the browser has answered, then the live state', async () => {
    const status = new FakePermission('prompt');
    const { watch, changes } = setup(status);
    expect(watch.state).toBe('unknown');
    watch.watch();
    expect(watch.state).toBe('unknown');
    await flushMicrotasks();
    expect(watch.state).toBe('prompt');
    // The first answer is not a change.
    expect(changes).toEqual([]);

    status.state = 'granted';
    expect(watch.state).toBe('granted');
  });

  it('calls back for every change, with the new state', async () => {
    const status = new FakePermission('prompt');
    const { watch, changes } = setup(status);
    watch.watch();
    await flushMicrotasks();
    status.set('granted');
    status.set('denied');
    status.set('prompt');
    expect(changes).toEqual(['granted', 'denied', 'prompt']);
  });

  it('watching twice asks once and listens once', async () => {
    const status = new FakePermission('prompt');
    const { watch, query, changes } = setup(status);
    watch.watch();
    watch.watch();
    await flushMicrotasks();
    watch.watch();
    expect(query).toHaveBeenCalledTimes(1);
    expect(status.listenerCount).toBe(1);
    status.set('granted');
    expect(changes).toEqual(['granted']);
  });

  it('unwatch stops the callbacks and forgets the state', async () => {
    const status = new FakePermission('granted');
    const { watch, changes } = setup(status);
    watch.watch();
    await flushMicrotasks();
    watch.unwatch();
    expect(status.listenerCount).toBe(0);
    expect(watch.state).toBe('unknown');
    status.set('denied');
    expect(changes).toEqual([]);
  });

  it('an unwatch before the browser answered leaves nothing attached, and a new watch works', async () => {
    const status = new FakePermission('prompt');
    const { watch, changes } = setup(status);
    watch.watch();
    watch.unwatch();
    await flushMicrotasks();
    expect(status.listenerCount).toBe(0);
    expect(watch.state).toBe('unknown');

    watch.watch();
    await flushMicrotasks();
    expect(status.listenerCount).toBe(1);
    status.set('granted');
    expect(changes).toEqual(['granted']);
  });

  it('stays unknown and silent when the browser cannot answer', async () => {
    const none = setup(null);
    none.watch.watch();
    await flushMicrotasks();
    expect(none.watch.state).toBe('unknown');

    const failing = watchMicPermission(() => Promise.reject(new Error('boom')), () => { throw new Error('unexpected'); });
    failing.watch();
    await flushMicrotasks();
    expect(failing.state).toBe('unknown');

    const throwing = watchMicPermission(() => { throw new Error('boom'); }, () => { throw new Error('unexpected'); });
    expect(() => { throwing.watch(); }).not.toThrow();
    expect(throwing.state).toBe('unknown');
    throwing.unwatch();
  });

  it('ignores a state it does not know', async () => {
    const status = new FakePermission('prompt');
    const { watch, changes } = setup(status);
    watch.watch();
    await flushMicrotasks();
    (status as { state: string }).state = 'something-new';
    expect(watch.state).toBe('unknown');
    status.set('something-new' as 'prompt');
    expect(changes).toEqual([]);
  });
});
