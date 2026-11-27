import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '@/contracts';
import {
  CLOUD_REPORT_A, CLOUD_REPORT_B, LOCAL_REPORT_A, RECORD_A, RECORD_A_LOCAL, RECORD_B, SUMMARY_ELSEWHERE, summaryFor,
} from '@/ui/report/fixtures';
import { mergeHistory, trendPoints } from './merge';

describe('mergeHistory', () => {
  it('merges local records and synced summaries by id, newest first', () => {
    const entries = mergeHistory(
      [RECORD_B, RECORD_A],
      [summaryFor(CLOUD_REPORT_A), SUMMARY_ELSEWHERE, summaryFor(CLOUD_REPORT_B)],
    );
    expect(entries.map((e) => e.id)).toEqual(['session-a', 'session-b', 'session-elsewhere']);
    expect(entries.map((e) => e.synced)).toEqual([true, true, true]);
    expect(entries.map((e) => e.record !== null)).toEqual([true, true, false]);
  });

  it('takes everything from the record on this device when there is one', () => {
    const stale = { ...summaryFor(CLOUD_REPORT_B), hintsUsed: 9, scores: { clarify: 1, solve: 1, code: 1, verify: 1, communicate: 1 } };
    const [entry] = mergeHistory([RECORD_B], [stale]);
    expect(entry).toMatchObject({
      id: 'session-b',
      problemTitle: 'Longest Substring Without Repeating Characters',
      durationSec: 1320,
      scores: { clarify: 4, solve: 3, code: 3, verify: 3, communicate: 3 },
      hintsUsed: 1,
      hybrid: { onDevice: 22, cloud: 16, avgOnDeviceMs: 600 },
      source: 'cloud',
      synced: true,
    });
    expect(entry!.average).toBeCloseTo(3.2);
    expect(entry!.record).toBe(RECORD_B);
  });

  it('keeps sessions that exist only as a synced summary', () => {
    const [entry] = mergeHistory([], [SUMMARY_ELSEWHERE]);
    expect(entry).toMatchObject({
      id: 'session-elsewhere', problemTitle: 'Two Sum', record: null, synced: true, hintsUsed: 2,
      scores: { clarify: 2, solve: 3, code: 3, verify: 2, communicate: 2 },
      hybrid: { onDevice: 0, cloud: 31, avgOnDeviceMs: null },
    });
    expect(entry!.average).toBeCloseTo(2.4);
  });

  it('keeps the real title of an own problem saved here, though its synced copy only says "Your own problem"', () => {
    // Synced summaries of pasted or generated problems never carry the title (wave 2 addendum).
    const own = { ...RECORD_A, id: 'own-1', problemId: 'pasted-1', problemTitle: 'Merge Meeting Rooms' };
    const synced = { ...summaryFor(CLOUD_REPORT_A), id: 'own-1', problemId: 'pasted-1', problemTitle: 'Your own problem' };
    const otherDevice = { ...synced, id: 'own-2', startedAt: synced.startedAt - 1000 };
    const entries = mergeHistory([own], [synced, otherDevice]);
    expect(entries.map((e) => [e.id, e.problemTitle])).toEqual([
      ['own-1', 'Merge Meeting Rooms'],
      ['own-2', 'Your own problem'],
    ]);
  });

  it('marks records that were never synced', () => {
    const [entry] = mergeHistory([RECORD_A_LOCAL], []);
    expect(entry).toMatchObject({ id: 'session-a-local', synced: false, source: 'local' });
  });

  it('falls back to the synced scores for a record saved without a report', () => {
    const bare = { ...RECORD_A, report: null };
    const [withSummary] = mergeHistory([bare], [summaryFor(CLOUD_REPORT_A)]);
    expect(withSummary).toMatchObject({ scores: { clarify: 4, solve: 4, code: 4, verify: 4, communicate: 3 }, source: 'cloud', hintsUsed: 0 });
    expect(withSummary!.record).toBe(bare);

    const [alone] = mergeHistory([{ ...bare, checklist: { ...bare.checklist, hintsUsed: 2 } }], []);
    expect(alone).toMatchObject({ scores: null, average: null, hybrid: null, source: null, hintsUsed: 2 });
  });

  it('treats a zero in a summary as "not scored", not as a score', () => {
    const partial = { ...SUMMARY_ELSEWHERE, scores: { clarify: 4, solve: 0, code: 2, verify: 0, communicate: 0 } };
    const [entry] = mergeHistory([], [partial]);
    expect(entry!.average).toBe(3);
  });

  it('keeps a record whose report cannot be read, without scores', () => {
    const broken = { ...RECORD_B, report: { ...CLOUD_REPORT_B, scores: null } } as unknown as SessionRecord;
    const [entry] = mergeHistory([broken], []);
    expect(entry).toMatchObject({ id: 'session-b', scores: null, average: null, source: null, hintsUsed: 1 });
    expect(entry!.record).toBe(broken);
  });

  it('is empty when there is nothing', () => {
    expect(mergeHistory([], [])).toEqual([]);
  });
});

describe('trendPoints', () => {
  const entries = mergeHistory([RECORD_A, RECORD_B, RECORD_A_LOCAL, { ...RECORD_A, id: 'no-report', report: null }], [SUMMARY_ELSEWHERE]);

  it('lists scored sessions oldest first with their average', () => {
    const points = trendPoints(entries);
    expect(points.map((p) => p.id)).toEqual(['session-elsewhere', 'session-b', 'session-a', 'session-a-local']);
    expect(points.map((p) => Number(p.average.toFixed(1)))).toEqual([2.4, 3.2, 3.8, 3.8]);
    expect(points[3]!.startedAt).toBe(LOCAL_REPORT_A.startedAt);
  });

  it('keeps only the most recent sessions when there are many', () => {
    expect(trendPoints(entries, 2).map((p) => p.id)).toEqual(['session-a', 'session-a-local']);
  });
});
