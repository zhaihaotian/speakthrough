import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@/contracts';
import { LIST_TIMEOUT_MS, MAX_SUMMARIES } from './summaryStore';
import { ANON, GOOGLE, harness, settle, signedIn, summary } from './testHarness';

describe('saveSummary', () => {
  it('writes the summary under the signed-in user', async () => {
    const h = await signedIn(ANON);
    await h.backend.saveSummary(summary('s1'));
    expect(h.port.docs.get('anon-1/s1')).toEqual(summary('s1'));
  });

  it('writes scores and metadata only: nothing else on the object reaches Firestore', async () => {
    const h = await signedIn(ANON);
    const leaky = { ...summary('s1'), lines: [{ text: 'what I said' }], code: 'def f(): pass' } as unknown as SessionSummary;

    await h.backend.saveSummary(leaky);

    const written = h.port.docs.get('anon-1/s1');
    expect(Object.keys(written ?? {}).sort()).toEqual([
      'durationSec', 'hintsUsed', 'hybrid', 'id', 'problemId', 'problemTitle', 'scores', 'source', 'startedAt',
    ]);
    expect(JSON.stringify(written)).not.toMatch(/what I said|def f/);
  });

  it('does nothing without a user', async () => {
    const h = harness();
    h.backend.init();
    await expect(h.backend.saveSummary(summary())).resolves.toBeUndefined();
    expect(h.port.calls.some((c) => c.startsWith('store.'))).toBe(false);
  });

  it('does nothing before init', async () => {
    const h = harness();
    h.port.user = ANON;
    await expect(h.backend.saveSummary(summary())).resolves.toBeUndefined();
    expect(h.port.calls).toEqual([]);
  });

  it('resolves while the write is still queued offline', async () => {
    const h = await signedIn(ANON);
    h.port.writes = 'pending';
    // Would hang forever if it waited for the server to confirm.
    await expect(h.backend.saveSummary(summary('s1'))).resolves.toBeUndefined();
    expect(h.port.calls).toContain('store.setSummary:anon-1/s1');
  });

  it.each(['reject', 'throw'] as const)('never rejects when the write fails (%s)', async (mode) => {
    const h = await signedIn(ANON);
    h.port.writes = mode;
    await expect(h.backend.saveSummary(summary('s1'))).resolves.toBeUndefined();
    await settle();
    expect(h.log.warn).toHaveBeenCalled();
    expect(h.port.docs.size).toBe(0);
  });

  it('does not upload a summary the rules would refuse, and names the bad fields', async () => {
    const h = await signedIn(ANON);
    const unscored = summary('s1', 1_795_000_000_000, { scores: { clarify: 3, solve: 0, code: 3, verify: 0, communicate: 3 } });

    await h.backend.saveSummary(unscored);

    expect(h.port.calls).toEqual([]);
    expect(String(h.log.warn.mock.calls[0]?.[0])).toContain('scores.solve, scores.verify');
  });

  it('replaces the document when the same session is saved again', async () => {
    const h = await signedIn(ANON);
    await h.backend.saveSummary(summary('s1', 1_795_000_000_000, { source: 'local' }));
    await h.backend.saveSummary(summary('s1', 1_795_000_000_000, { source: 'cloud' }));
    expect(h.port.docs.size).toBe(1);
    expect(h.port.docs.get('anon-1/s1')?.source).toBe('cloud');
  });

  it('writes the user profile once per account, and again after the guest becomes a Google user', async () => {
    const h = await signedIn(ANON);
    await h.backend.saveSummary(summary('s1'));
    await h.backend.saveSummary(summary('s2'));
    expect(h.port.calls.filter((c) => c.startsWith('store.setProfile'))).toEqual(['store.setProfile:anon-1']);
    expect(h.port.profiles.get('anon-1')).toEqual({ anonymous: true });

    await h.backend.signInWithGoogle();
    await h.backend.saveSummary(summary('s3'));
    expect(h.port.calls.filter((c) => c.startsWith('store.setProfile'))).toHaveLength(2);
    expect(h.port.profiles.get('anon-1')).toEqual({ anonymous: false });
  });
});

describe('listSummaries', () => {
  it('returns the user\'s summaries, newest first', async () => {
    const h = await signedIn(ANON);
    await h.backend.saveSummary(summary('old', 1_000_000));
    await h.backend.saveSummary(summary('new', 3_000_000));
    await h.backend.saveSummary(summary('mid', 2_000_000));
    h.port.docs.set('someone-else/theirs', { ...summary('theirs', 9_000_000) });

    const list = await h.backend.listSummaries();

    expect(list.map((s) => s.id)).toEqual(['new', 'mid', 'old']);
    expect(list[0]).toEqual(summary('new', 3_000_000));
    expect(h.port.listCalls).toEqual([{ uid: 'anon-1', max: MAX_SUMMARIES, source: 'default' }]);
  });

  it('returns [] without a user and before init', async () => {
    const started = harness();
    started.backend.init();
    expect(await started.backend.listSummaries()).toEqual([]);

    const cold = harness();
    cold.port.user = ANON;
    expect(await cold.backend.listSummaries()).toEqual([]);
    expect(cold.port.calls).toEqual([]);
  });

  it('skips documents that are not valid summaries', async () => {
    const h = await signedIn(ANON);
    h.port.docs.set('anon-1/good', { ...summary('good') });
    h.port.docs.set('anon-1/bad-score', { ...summary('bad-score'), scores: { clarify: 9 } });
    h.port.docs.set('anon-1/junk', { hello: 'world' });
    expect((await h.backend.listSummaries()).map((s) => s.id)).toEqual(['good']);
  });

  it('reads only this device\'s copy when offline', async () => {
    const h = await signedIn(ANON);
    h.port.docs.set('anon-1/s1', { ...summary('s1') });
    h.online.value = false;
    h.port.serverRead = 'pending';

    expect((await h.backend.listSummaries()).map((s) => s.id)).toEqual(['s1']);
    expect(h.port.listCalls.map((c) => c.source)).toEqual(['cache']);
    expect(h.timers).toEqual([]);
  });

  it('falls back to this device\'s copy when the server read fails', async () => {
    const h = await signedIn(ANON);
    h.port.cachedDocs = new Map([['anon-1/cached', { ...summary('cached') }]]);
    h.port.serverRead = 'reject';

    expect((await h.backend.listSummaries()).map((s) => s.id)).toEqual(['cached']);
    expect(h.port.listCalls.map((c) => c.source)).toEqual(['default', 'cache']);
  });

  it('falls back to this device\'s copy when the server does not answer in time', async () => {
    const h = await signedIn(ANON);
    h.port.cachedDocs = new Map([['anon-1/cached', { ...summary('cached') }]]);
    h.port.serverRead = 'pending';

    const pending = h.backend.listSummaries();
    await settle();
    expect(h.timers).toHaveLength(1);
    expect(h.timers[0]?.ms).toBe(LIST_TIMEOUT_MS);
    h.timers[0]?.cb();

    expect((await pending).map((s) => s.id)).toEqual(['cached']);
  });

  it('clears its timer when the server answers in time', async () => {
    const h = await signedIn(ANON);
    await h.backend.listSummaries();
    expect(h.timers).toHaveLength(1);
    expect(h.timers[0]?.cleared).toBe(true);
  });

  it('never rejects: [] when neither the server nor the cache can be read', async () => {
    const h = await signedIn(ANON);
    h.port.serverRead = 'reject';
    h.port.cacheRead = 'reject';
    await expect(h.backend.listSummaries()).resolves.toEqual([]);
  });
});

describe('deleteSummary', () => {
  it('removes that summary of the signed-in user and leaves the others', async () => {
    const h = await signedIn(ANON);
    await h.backend.saveSummary(summary('keep', 2_000_000));
    await h.backend.saveSummary(summary('gone', 1_000_000));
    h.port.docs.set('someone-else/gone', { ...summary('gone') });
    h.port.calls.length = 0;

    await h.backend.deleteSummary('gone');

    expect(h.port.calls).toEqual(['store.deleteSummary:anon-1/gone']);
    expect((await h.backend.listSummaries()).map((s) => s.id)).toEqual(['keep']);
    expect(h.port.docs.has('someone-else/gone')).toBe(true);
  });

  it('does nothing without a user', async () => {
    const h = harness();
    h.backend.init();
    await expect(h.backend.deleteSummary('s1')).resolves.toBeUndefined();
    expect(h.port.calls.some((c) => c.startsWith('store.'))).toBe(false);
  });

  it('does nothing before init', async () => {
    const h = harness();
    h.port.user = ANON;
    await expect(h.backend.deleteSummary('s1')).resolves.toBeUndefined();
    expect(h.port.calls).toEqual([]);
  });

  it('resolves while the delete is still queued offline, and History no longer lists the summary', async () => {
    const h = await signedIn(ANON);
    await h.backend.saveSummary(summary('s1'));
    h.online.value = false;
    h.port.writes = 'pending';

    // Would hang forever if it waited for the server to confirm.
    await expect(h.backend.deleteSummary('s1')).resolves.toBeUndefined();

    expect(await h.backend.listSummaries()).toEqual([]);
  });

  it.each(['reject', 'throw'] as const)('never rejects when the delete fails (%s)', async (mode) => {
    const h = await signedIn(ANON);
    await h.backend.saveSummary(summary('s1'));
    h.port.writes = mode;

    await expect(h.backend.deleteSummary('s1')).resolves.toBeUndefined();
    await settle();

    expect(h.log.warn).toHaveBeenCalledTimes(1);
    expect(String(h.log.warn.mock.calls[0]?.[0])).toContain('deleted session summary');
    expect(h.port.docs.has('anon-1/s1')).toBe(true);
  });

  it('is quiet about a summary that was never synced', async () => {
    const h = await signedIn(ANON);
    await expect(h.backend.deleteSummary('only-on-this-device')).resolves.toBeUndefined();
    await settle();
    expect(h.log.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['empty', ''], ['a path into another collection', 'a/b/c'], ['dot', '.'], ['dot dot', '..'],
    ['a reserved name', '__name__'], ['too long', 'x'.repeat(129)],
    ['not a string', 42 as unknown as string], ['undefined', undefined as unknown as string],
  ])('never hands the SDK an id that is not a document name (%s)', async (_label, id) => {
    const h = await signedIn(ANON);
    await expect(h.backend.deleteSummary(id)).resolves.toBeUndefined();
    expect(h.port.calls).toEqual([]);
  });

  it('deletes under the account that is signed in now, not the one that saved', async () => {
    const h = await signedIn(ANON);
    await h.backend.saveSummary(summary('s1'));
    h.port.emitUser(GOOGLE);
    h.port.calls.length = 0;

    await h.backend.deleteSummary('s1');

    expect(h.port.calls).toEqual(['store.deleteSummary:google-1/s1']);
    expect(h.port.docs.has('anon-1/s1')).toBe(true);
  });

  it('lets the same session be synced again afterwards (a deferred report that completes later)', async () => {
    const h = await signedIn(ANON);
    await h.backend.saveSummary(summary('s1'));
    await h.backend.deleteSummary('s1');
    await h.backend.saveSummary(summary('s1'));
    expect((await h.backend.listSummaries()).map((s) => s.id)).toEqual(['s1']);
  });

  it('can be called twice for the same id', async () => {
    const h = await signedIn(ANON);
    await h.backend.saveSummary(summary('s1'));
    await Promise.all([h.backend.deleteSummary('s1'), h.backend.deleteSummary('s1')]);
    await settle();
    expect(await h.backend.listSummaries()).toEqual([]);
    expect(h.log.warn).not.toHaveBeenCalled();
  });
});
