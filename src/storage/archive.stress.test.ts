// The archive under the conditions a real browser tab meets: several callers at once, site data
// cleared while the app is open, a session far larger than usual.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionRecord } from '@/contracts';
import { createLocalArchiveWith, OPEN_TIMEOUT_MS } from './archive';

function session(id: string, startedAt: number, patch: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id, problemId: 'p', problemTitle: 'P', startedAt, durationSec: 600,
    style: { format: 'google', strictness: 'strict', allowRun: true },
    lines: [], tips: [], versions: [], checklist: { hintsUsed: 0, stuckSec: 0 }, moves: [],
    reportInput: null, report: null,
    ...patch,
  };
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('blocked: the archive kept its connection open'));
  });
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

describe('local archive under stress', () => {
  it('opens the database once when the first calls arrive together', async () => {
    const open = vi.spyOn(globalThis.indexedDB, 'open');
    const archive = createLocalArchiveWith({ name: 'together' });

    const [, , listed, found] = await Promise.all([
      archive.saveSession(session('a', 1_000)),
      archive.saveSession(session('b', 2_000)),
      archive.listSessions(),
      archive.getSession('nope'),
    ]);

    expect(open).toHaveBeenCalledTimes(1);
    expect(found).toBeUndefined();
    expect(listed.length).toBeLessThanOrEqual(2);
    expect((await archive.listSessions()).map((s) => s.id)).toEqual(['b', 'a']);
  });

  it('keeps every record when many sessions are saved at once', async () => {
    const archive = createLocalArchiveWith({ name: 'many' });
    await Promise.all(Array.from({ length: 200 }, (_, i) => archive.saveSession(session(`s${i}`, 1_000 + i))));

    const listed = await archive.listSessions();

    expect(listed).toHaveLength(200);
    expect(listed[0]?.id).toBe('s199');
    expect(listed.at(-1)?.id).toBe('s0');
  });

  it('lets the browser clear the site data while the app is open, and works again afterwards', async () => {
    const archive = createLocalArchiveWith({ name: 'cleared' });
    await archive.saveSession(session('before', 1_000));

    // "Clear site data" in the browser: must not hang behind this tab's open connection.
    await deleteDatabase('cleared');

    expect(await archive.listSessions()).toEqual([]);
    await archive.saveSession(session('after', 2_000));
    expect((await archive.listSessions()).map((s) => s.id)).toEqual(['after']);
  });

  it('stores a very long session whole: an hour of transcript and twenty code versions', async () => {
    const archive = createLocalArchiveWith({ name: 'long' });
    const long = session('long', 1_000, {
      lines: Array.from({ length: 5_000 }, (_, i) => ({
        id: `l${i}`, t: i, who: i % 2 ? 'you' : 'interviewer', text: 'word '.repeat(60), tag: null, source: null,
        latencyMs: null, hintLevel: null, askChip: false, typed: false,
      })) as SessionRecord['lines'],
      versions: Array.from({ length: 20 }, (_, i) => ({
        version: i + 1, atSec: i * 60, code: 'x = 1\n'.repeat(2_000), passed: i, total: 20, tooSlow: false,
        firstFail: null, label: null,
      })),
    });

    await archive.saveSession(long);

    expect(await archive.getSession('long')).toEqual(long);
  });

  it('gives each reader its own copy: changing a returned record does not change the saved one', async () => {
    const archive = createLocalArchiveWith({ name: 'copies' });
    await archive.saveSession(session('a', 1_000, { problemTitle: 'Saved title' }));

    const first = await archive.getSession('a');
    if (first) first.problemTitle = 'Changed by a screen';

    expect((await archive.getSession('a'))?.problemTitle).toBe('Saved title');
    expect((await archive.listSessions())[0]?.problemTitle).toBe('Saved title');
  });

  it.each([
    ['empty', ''], ['undefined', undefined as unknown as string], ['an object', {} as unknown as string],
  ])('answers "not found" for an id that cannot be a key (%s), without throwing', async (_label, id) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const archive = createLocalArchiveWith({ name: 'bad-keys' });
    await archive.saveSession(session('a', 1_000));

    await expect(archive.getSession(id)).resolves.toBeUndefined();
    expect((await archive.listSessions()).map((s) => s.id)).toEqual(['a']);
  });

  it('deleting twice, or at the same time as a save of another record, leaves the right records', async () => {
    const archive = createLocalArchiveWith({ name: 'delete-race' });
    await archive.saveSession(session('a', 1_000));

    await Promise.all([archive.deleteSession('a'), archive.deleteSession('a'), archive.saveSession(session('b', 2_000))]);

    expect((await archive.listSessions()).map((s) => s.id)).toEqual(['b']);
  });
});

describe('local archive when the browser\'s storage never answers', () => {
  interface Timer { cb: () => void; ms: number; cleared: boolean }

  function setup(name: string) {
    const timers: Timer[] = [];
    const archive = createLocalArchiveWith({
      name,
      setTimeout: (cb, ms) => {
        const timer = { cb, ms, cleared: false };
        timers.push(timer);
        return timer;
      },
      clearTimeout: (handle) => { (handle as Timer).cleared = true; },
    });
    return { archive, timers };
  }

  /** An open request that never succeeds and never fails: a hung browser profile. */
  function hang(): { restore(): void } {
    const spy = vi.spyOn(globalThis.indexedDB, 'open').mockImplementation(() => new IDBOpenDBRequest());
    return { restore: () => spy.mockRestore() };
  }

  const tick = async (): Promise<void> => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };

  it('gives up after a time limit: reads come back empty and writes are refused, instead of hanging', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    hang();
    const { archive, timers } = setup('hung');

    const listed = archive.listSessions();
    const saved = archive.saveSession(session('a', 1_000)).then(() => 'saved', (err: unknown) => err);
    await tick();
    // Both callers wait on the same open, under one time limit.
    expect(timers).toHaveLength(1);
    expect(timers[0]?.ms).toBe(OPEN_TIMEOUT_MS);
    timers[0]?.cb();

    expect(await listed).toEqual([]);
    expect(await saved).toBeInstanceOf(Error);
    expect(String(await saved)).toMatch(/did not answer/);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('starts over on the next call, and works once the storage answers again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const hung = hang();
    const { archive, timers } = setup('recovers');
    const first = archive.listProblems();
    await tick();
    timers[0]?.cb();
    expect(await first).toEqual([]);

    hung.restore();
    await archive.saveSession(session('a', 1_000));

    expect((await archive.listSessions()).map((s) => s.id)).toEqual(['a']);
  });

  it('clears its timer when the storage answers in time', async () => {
    const { archive, timers } = setup('prompt');
    await archive.saveSession(session('a', 1_000));
    await archive.listSessions();

    expect(timers).toHaveLength(1);
    expect(timers[0]?.cleared).toBe(true);
  });

  it('lets go of a connection that arrives after everyone stopped waiting for it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { archive, timers } = setup('late');
    // The first open is slow, not dead: it completes only after the time limit has passed.
    const pending = archive.listSessions();
    timers[0]?.cb();
    expect(await pending).toEqual([]);
    await tick();

    // If the late connection were still held open, clearing the site data would be blocked.
    await archive.saveSession(session('a', 1_000));
    await deleteDatabase('late');
    expect(await archive.listSessions()).toEqual([]);
  });
});
