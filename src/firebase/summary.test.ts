import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@/contracts';
import { checkSummary, SUMMARY_FIELDS, SUMMARY_LIMITS, summaryFromDoc, summaryToDoc } from './summary';

function summary(patch: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id: 'ses-m1abc-1',
    problemId: 'longest-substring',
    problemTitle: 'Longest substring without repeats',
    startedAt: 1_795_000_000_000,
    durationSec: 660,
    scores: { clarify: 3, solve: 4, code: 3, verify: 2, communicate: 3 },
    hintsUsed: 1,
    hybrid: { onDevice: 15, cloud: 2, avgOnDeviceMs: 612 },
    source: 'cloud',
    ...patch,
  };
}

function problemsOf(value: unknown): string[] {
  const checked = checkSummary(value);
  return checked.ok ? [] : checked.problems;
}

describe('summaryToDoc', () => {
  it('passes a valid summary through unchanged', () => {
    const checked = summaryToDoc(summary());
    expect(checked).toEqual({ ok: true, summary: summary() });
  });

  it('writes exactly the nine summary fields', () => {
    const checked = summaryToDoc(summary());
    expect(checked.ok && Object.keys(checked.summary).sort()).toEqual([...SUMMARY_FIELDS].sort());
  });

  it('leaves behind anything that is not a summary field: no transcript, no code', () => {
    const withExtras = {
      ...summary(),
      lines: [{ who: 'you', text: 'I would use a sliding window.' }],
      code: 'def f(s): ...',
      transcript: 'everything that was said',
      scores: { ...summary().scores, bonus: 4 },
      hybrid: { ...summary().hybrid, rule: 7, avgCloudMs: 900 },
    } as unknown as SessionSummary;

    const checked = summaryToDoc(withExtras);

    expect(checked).toEqual({ ok: true, summary: summary() });
    expect(JSON.stringify(checked)).not.toMatch(/sliding window|def f|everything that was said|bonus|avgCloudMs/);
  });

  it('returns a copy, not the caller\'s objects', () => {
    const input = summary();
    const checked = summaryToDoc(input);
    expect(checked.ok && checked.summary).not.toBe(input);
    expect(checked.ok && checked.summary.scores).not.toBe(input.scores);
    expect(checked.ok && checked.summary.hybrid).not.toBe(input.hybrid);
  });

  it('accepts a local report and a session with no on-device calls', () => {
    const local = summary({ source: 'local', hybrid: { onDevice: 0, cloud: 0, avgOnDeviceMs: null }, hintsUsed: 0, durationSec: 0 });
    expect(summaryToDoc(local)).toEqual({ ok: true, summary: local });
  });

  it('accepts every score from 1 to 4', () => {
    for (const score of [1, 2, 3, 4]) {
      const scores = { clarify: score, solve: score, code: score, verify: score, communicate: score };
      expect(summaryToDoc(summary({ scores })).ok).toBe(true);
    }
  });

  it('cuts a very long title instead of refusing the summary', () => {
    const checked = summaryToDoc(summary({ problemTitle: `  ${'Long title '.repeat(40)}` }));
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.summary.problemTitle.startsWith('Long title Long title')).toBe(true);
    expect(checked.summary.problemTitle.length).toBeLessThanOrEqual(SUMMARY_LIMITS.titleLength);
  });

  it('never splits a character when cutting a title', () => {
    const checked = summaryToDoc(summary({ problemTitle: '🙂'.repeat(150) }));
    expect(checked.ok && checked.summary.problemTitle).toBe('🙂'.repeat(100));
    expect(checked.ok && checked.summary.problemTitle.length).toBeLessThanOrEqual(SUMMARY_LIMITS.titleLength);
  });

  it('stores negative zero as plain zero', () => {
    const checked = summaryToDoc(summary({ hintsUsed: -0, hybrid: { onDevice: -0, cloud: -0, avgOnDeviceMs: null } }));
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(Object.is(checked.summary.hintsUsed, 0)).toBe(true);
    expect(Object.is(checked.summary.hybrid.onDevice, 0)).toBe(true);
    expect(Object.is(checked.summary.hybrid.cloud, 0)).toBe(true);
  });
});

describe('summaryToDoc: what it refuses', () => {
  it.each([
    ['an empty id', { id: '' }, 'id'],
    ['an id with a slash', { id: 'a/b' }, 'id'],
    ['an id that is a path dot', { id: '..' }, 'id'],
    ['a reserved id', { id: '__name__' }, 'id'],
    ['an id that is too long', { id: 'x'.repeat(129) }, 'id'],
    ['an empty problem id', { problemId: '' }, 'problemId'],
    ['a problem id that is too long', { problemId: 'p'.repeat(129) }, 'problemId'],
    ['an empty title', { problemTitle: '   ' }, 'problemTitle'],
    ['a zero start time', { startedAt: 0 }, 'startedAt'],
    ['a start time in seconds past 2100', { startedAt: SUMMARY_LIMITS.maxStartedAt + 1 }, 'startedAt'],
    ['a NaN start time', { startedAt: Number.NaN }, 'startedAt'],
    ['a negative duration', { durationSec: -1 }, 'durationSec'],
    ['a duration over a day', { durationSec: 86_401 }, 'durationSec'],
    ['an infinite duration', { durationSec: Number.POSITIVE_INFINITY }, 'durationSec'],
    ['negative hints', { hintsUsed: -1 }, 'hintsUsed'],
    ['fractional hints', { hintsUsed: 1.5 }, 'hintsUsed'],
    ['too many hints', { hintsUsed: 101 }, 'hintsUsed'],
    ['a negative on-device count', { hybrid: { onDevice: -1, cloud: 0, avgOnDeviceMs: null } }, 'hybrid.onDevice'],
    ['a fractional cloud count', { hybrid: { onDevice: 1, cloud: 0.5, avgOnDeviceMs: 1 } }, 'hybrid.cloud'],
    ['a negative average', { hybrid: { onDevice: 1, cloud: 0, avgOnDeviceMs: -1 } }, 'hybrid.avgOnDeviceMs'],
    ['a NaN average', { hybrid: { onDevice: 1, cloud: 0, avgOnDeviceMs: Number.NaN } }, 'hybrid.avgOnDeviceMs'],
    ['an absurd average', { hybrid: { onDevice: 1, cloud: 0, avgOnDeviceMs: 600_001 } }, 'hybrid.avgOnDeviceMs'],
    ['an unknown source', { source: 'device' }, 'source'],
  ] as [string, Record<string, unknown>, string][])('%s', (_label, patch, field) => {
    expect(problemsOf({ ...summary(), ...patch })).toEqual([field]);
  });

  it.each([
    ['zero (a dimension the report did not score)', 0],
    ['five', 5],
    ['a fraction', 2.5],
    ['a string', '3'],
    ['null', null],
    ['missing', undefined],
  ])('a score that is %s', (_label, score) => {
    const scores = { ...summary().scores, verify: score } as unknown as SessionSummary['scores'];
    expect(problemsOf(summary({ scores }))).toEqual(['scores.verify']);
  });

  it('wrong types for every field at once, each reported by name', () => {
    expect(problemsOf({
      id: 7, problemId: null, problemTitle: 3, startedAt: '2026', durationSec: '660', scores: 'good',
      hintsUsed: '1', hybrid: null, source: 1,
    })).toEqual([
      'id', 'problemId', 'problemTitle', 'startedAt', 'durationSec',
      'scores.clarify', 'scores.solve', 'scores.code', 'scores.verify', 'scores.communicate',
      'hintsUsed', 'hybrid.onDevice', 'hybrid.cloud', 'hybrid.avgOnDeviceMs', 'source',
    ]);
  });

  it.each([['null', null], ['a string', 'summary'], ['an array', [summary()]], ['undefined', undefined]])(
    'a value that is %s', (_label, value) => {
      expect(problemsOf(value)).toEqual(['not an object']);
    },
  );

  it('a missing average is not the same as "no average"', () => {
    const hybrid = { onDevice: 1, cloud: 0 } as unknown as SessionSummary['hybrid'];
    expect(problemsOf(summary({ hybrid }))).toEqual(['hybrid.avgOnDeviceMs']);
  });
});

describe('summaryFromDoc', () => {
  it('reads back what summaryToDoc wrote', () => {
    const checked = summaryToDoc(summary());
    expect(checked.ok && summaryFromDoc('ses-m1abc-1', checked.summary)).toEqual(summary());
  });

  it('takes the id from the document, whatever the data says', () => {
    expect(summaryFromDoc('real-id', { ...summary(), id: 'forged-id' })?.id).toBe('real-id');
    const { id: _id, ...withoutId } = summary();
    expect(summaryFromDoc('real-id', withoutId)?.id).toBe('real-id');
  });

  it('ignores fields it does not know', () => {
    expect(summaryFromDoc('ses-m1abc-1', { ...summary(), updatedAt: { seconds: 1 }, verdict: 'hire' })).toEqual(summary());
  });

  it.each([
    ['null', null],
    ['a string', 'x'],
    ['an array', []],
    ['an empty document', {}],
    ['a document with a bad score', { ...summary(), scores: { ...summary().scores, code: 9 } }],
    ['a document with a missing field', { ...summary(), hybrid: undefined }],
  ])('returns null for %s', (_label, data) => {
    expect(summaryFromDoc('ses-m1abc-1', data)).toBeNull();
  });
});
