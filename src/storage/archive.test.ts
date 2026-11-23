import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Problem, SessionRecord } from '@/contracts';
import { createLocalArchiveWith, DB_NAME, DB_VERSION } from './archive';
import { createLocalArchive } from './index';

function session(id: string, startedAt: number, patch: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id,
    problemId: 'longest-substring',
    problemTitle: 'Longest substring without repeats',
    startedAt,
    durationSec: 660,
    style: { format: 'google', strictness: 'strict', allowRun: true },
    lines: [
      {
        id: 'l1', t: 5, who: 'interviewer', text: 'Here is the problem.', tag: null, source: 'bank',
        latencyMs: null, hintLevel: null, askChip: false, typed: false,
      },
      {
        id: 'l2', t: 40, who: 'you', text: 'Can the string be empty?', tag: 'question', source: null,
        latencyMs: null, hintLevel: null, askChip: false, typed: false,
      },
    ],
    tips: [],
    versions: [{
      version: 1, atSec: 420, code: 'def f(s):\n    return 0\n', passed: 3, total: 12, tooSlow: false,
      firstFail: '"abba": expected 2, got 3', label: null,
    }],
    checklist: { hintsUsed: 1, stuckSec: 30, clarify: { at: 40, by: 'candidate', detail: 'asked about empty input' } },
    moves: [{ t: 41, move: 'answer' }],
    reportInput: null,
    report: null,
    ...patch,
  };
}

function problem(id: string, title = 'Two sum'): Problem {
  return {
    id,
    title,
    difficulty: 'easy',
    topics: ['hash map'],
    source: 'pasted',
    statement: 'Return the indices of the two numbers that add up to `target`.',
    spoken: 'given a list of numbers and a target, find the two that add up to it.',
    examples: [{ args: [[2, 7, 11], 9], expected: [0, 1], input: 'nums = [2, 7, 11], target = 9', output: '[0, 1]' }],
    entry: 'def two_sum(nums: list[int], target: int) -> list[int]',
    functionName: 'two_sum',
    starterCode: 'def two_sum(nums, target):\n    pass\n',
    compare: 'unordered',
    speechPhrases: ['hash map'],
    hidden: {
      constraints: [],
      edgeCases: [],
      approaches: [],
      referenceSolution: 'def two_sum(nums, target):\n    return [0, 1]\n',
      slowSolution: 'def two_sum(nums, target):\n    return [0, 1]\n',
      hints: { leading: 'a', narrower: 'b', technique: 'c', keyStep: 'd' },
      tests: [{ kind: 'example', args: [[2, 7, 11], 9], expected: [0, 1] }],
      followUps: [],
      largeInputSpoken: '100,000 numbers',
    },
  };
}

/** Opens the database without idb, to look at what was really created. */
function rawOpen(name: string, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('blocked'));
  });
}

beforeEach(() => {
  // A fresh, empty IndexedDB for every test.
  globalThis.indexedDB = new IDBFactory();
});

describe('local archive: sessions', () => {
  it('saves a full record and reads it back unchanged', async () => {
    const archive = createLocalArchiveWith();
    const record = session('s1', 1_000);
    await archive.saveSession(record);
    expect(await archive.getSession('s1')).toEqual(record);
  });

  it('returns undefined for a session that is not there', async () => {
    const archive = createLocalArchiveWith();
    expect(await archive.getSession('nope')).toBeUndefined();
  });

  it('lists sessions newest first', async () => {
    const archive = createLocalArchiveWith();
    await archive.saveSession(session('middle', 2_000));
    await archive.saveSession(session('oldest', 1_000));
    await archive.saveSession(session('newest', 3_000));

    const ids = (await archive.listSessions()).map((s) => s.id);
    expect(ids).toEqual(['newest', 'middle', 'oldest']);
  });

  it('lists nothing when nothing was saved', async () => {
    expect(await createLocalArchiveWith().listSessions()).toEqual([]);
  });

  it('replaces a record saved again under the same id', async () => {
    const archive = createLocalArchiveWith();
    await archive.saveSession(session('s1', 1_000));
    await archive.saveSession(session('s1', 1_000, { durationSec: 900 }));

    const all = await archive.listSessions();
    expect(all).toHaveLength(1);
    expect(all[0]?.durationSec).toBe(900);
  });

  it('deletes one session and leaves the others', async () => {
    const archive = createLocalArchiveWith();
    await archive.saveSession(session('a', 1_000));
    await archive.saveSession(session('b', 2_000));

    await archive.deleteSession('a');

    expect(await archive.getSession('a')).toBeUndefined();
    expect((await archive.listSessions()).map((s) => s.id)).toEqual(['b']);
  });

  it('deleting a session that is not there is not an error', async () => {
    await expect(createLocalArchiveWith().deleteSession('ghost')).resolves.toBeUndefined();
  });

  it('refuses a record that could never be listed or found again', async () => {
    const archive = createLocalArchiveWith();
    await expect(archive.saveSession(session('', 1_000))).rejects.toThrow(/without an id/);
    await expect(archive.saveSession(session('s1', Number.NaN))).rejects.toThrow(/start time/);
    expect(await archive.listSessions()).toEqual([]);
  });

  it('stores a JSON-safe copy when a record carries something that cannot be cloned', async () => {
    const archive = createLocalArchiveWith();
    const record = session('s1', 1_000);
    const poisoned = { ...record, onDone: () => 1 } as unknown as SessionRecord;

    await archive.saveSession(poisoned);

    expect(await archive.getSession('s1')).toEqual(record);
  });
});

describe('local archive: problems', () => {
  it('saves and lists the user\'s problems, most recently saved first', async () => {
    let clock = 100;
    const archive = createLocalArchiveWith({ now: () => clock });
    await archive.saveProblem(problem('first'));
    clock = 200;
    await archive.saveProblem(problem('second'));
    clock = 300;
    await archive.saveProblem(problem('third'));

    expect((await archive.listProblems()).map((p) => p.id)).toEqual(['third', 'second', 'first']);
  });

  it('returns problems exactly as they were saved, hidden notes included', async () => {
    const archive = createLocalArchiveWith({ now: () => 1 });
    const original = problem('two-sum');
    await archive.saveProblem(original);
    expect(await archive.listProblems()).toEqual([original]);
  });

  it('saving a problem again replaces it and moves it to the top', async () => {
    let clock = 100;
    const archive = createLocalArchiveWith({ now: () => clock });
    await archive.saveProblem(problem('a', 'Old title'));
    clock = 200;
    await archive.saveProblem(problem('b'));
    clock = 300;
    await archive.saveProblem(problem('a', 'New title'));

    const list = await archive.listProblems();
    expect(list.map((p) => p.id)).toEqual(['a', 'b']);
    expect(list[0]?.title).toBe('New title');
  });

  it('deletes a problem', async () => {
    const archive = createLocalArchiveWith({ now: () => 1 });
    await archive.saveProblem(problem('a'));
    await archive.saveProblem(problem('b'));
    await archive.deleteProblem('a');
    await archive.deleteProblem('never-saved');
    expect((await archive.listProblems()).map((p) => p.id)).toEqual(['b']);
  });

  it('refuses a problem without an id', async () => {
    const archive = createLocalArchiveWith();
    await expect(archive.saveProblem(problem(''))).rejects.toThrow(/without an id/);
  });

  it('keeps sessions and problems apart', async () => {
    const archive = createLocalArchiveWith({ now: () => 1 });
    await archive.saveSession(session('same-id', 1_000));
    await archive.saveProblem(problem('same-id'));
    await archive.deleteProblem('same-id');
    expect(await archive.getSession('same-id')).toBeDefined();
  });
});

describe('local archive: the database', () => {
  it('uses the database "speakthrough" with a sessions store indexed by startedAt and a problems store', async () => {
    await createLocalArchive().saveSession(session('s1', 1_000));

    expect(DB_NAME).toBe('speakthrough');
    const db = await rawOpen(DB_NAME);
    try {
      expect(db.version).toBe(DB_VERSION);
      expect([...db.objectStoreNames].sort()).toEqual(['problems', 'sessions']);
      const tx = db.transaction(['sessions', 'problems'], 'readonly');
      const sessions = tx.objectStore('sessions');
      expect(sessions.keyPath).toBe('id');
      expect([...sessions.indexNames]).toEqual(['startedAt']);
      expect(sessions.index('startedAt').keyPath).toBe('startedAt');
      expect(tx.objectStore('problems').keyPath).toBe('id');
    } finally {
      db.close();
    }
  });

  it('keeps data for the next visit', async () => {
    await createLocalArchiveWith({ now: () => 1 }).saveSession(session('s1', 1_000));
    await createLocalArchiveWith({ now: () => 1 }).saveProblem(problem('p1'));

    const later = createLocalArchiveWith();
    expect((await later.listSessions()).map((s) => s.id)).toEqual(['s1']);
    expect((await later.listProblems()).map((p) => p.id)).toEqual(['p1']);
  });

  it('keeps separately named databases apart', async () => {
    await createLocalArchiveWith({ name: 'one' }).saveSession(session('s1', 1_000));
    expect(await createLocalArchiveWith({ name: 'two' }).listSessions()).toEqual([]);
  });

  it('does not block a newer build in another tab from upgrading the database', async () => {
    const archive = createLocalArchiveWith({ name: 'upgrade-me' });
    await archive.saveSession(session('s1', 1_000));

    const upgraded = await rawOpen('upgrade-me', DB_VERSION + 1);
    expect(upgraded.version).toBe(DB_VERSION + 1);
    upgraded.close();
  });

  it('reads as empty and refuses writes when IndexedDB is unavailable, then recovers', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const working = globalThis.indexedDB;
    const archive = createLocalArchiveWith();

    // @ts-expect-error simulating a browser profile without IndexedDB
    globalThis.indexedDB = undefined;
    expect(await archive.listSessions()).toEqual([]);
    expect(await archive.listProblems()).toEqual([]);
    expect(await archive.getSession('s1')).toBeUndefined();
    await expect(archive.saveSession(session('s1', 1_000))).rejects.toBeDefined();
    await expect(archive.saveProblem(problem('p1'))).rejects.toBeDefined();
    await expect(archive.deleteSession('s1')).rejects.toBeDefined();
    // One warning, not one per call.
    expect(warn).toHaveBeenCalledTimes(1);

    globalThis.indexedDB = working;
    await archive.saveSession(session('s1', 1_000));
    expect((await archive.listSessions()).map((s) => s.id)).toEqual(['s1']);
  });
});
