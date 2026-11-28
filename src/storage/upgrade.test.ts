import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_METER } from '@/contracts';
import type { MeterSnapshot, Report, SessionRecord } from '@/contracts';
import { createLocalArchiveWith } from './archive';
import { upgradeMeter, upgradeRecord } from './upgrade';

/** The meter of the first real run, as the first build stored it: every cloud voice line counted as cloud. */
const OLD_METER = {
  onDevice: 21, cloud: 11, rule: 4, avgOnDeviceMs: 1650, avgCloudMs: 1900,
  byTask: {
    classifyUtterance: { onDevice: 14, cloud: 0, rule: 2 },
    speak: { onDevice: 0, cloud: 9, rule: 0 },
    reviewCode: { onDevice: 0, cloud: 1, rule: 0 },
    finalReport: { onDevice: 0, cloud: 1, rule: 0 },
  },
} as unknown as MeterSnapshot;

function record(id: string, hybrid: MeterSnapshot | undefined, startedAt = 1_795_000_000_000): SessionRecord {
  const report = hybrid === undefined ? null : ({ id, problemId: 'p', hybrid, source: 'cloud' } as unknown as Report);
  return {
    id, problemId: 'p', problemTitle: 'P', startedAt, durationSec: 600,
    style: { format: 'google', strictness: 'strict', allowRun: true },
    lines: [], tips: [], versions: [], checklist: { hintsUsed: 0, stuckSec: 0 }, moves: [],
    reportInput: null, report,
  };
}

/** A meter of a later build: the cloud voice kept apart in `voice`, and still listed under `speak`. */
const VOICE_METER = {
  ...EMPTY_METER, cloud: 2, voice: 9, avgVoiceMs: 800, byTask: { speak: { onDevice: 0, cloud: 9 } },
} as unknown as MeterSnapshot;

describe('upgradeMeter', () => {
  it('takes the voice lines out of the cloud count of a meter saved before the split', () => {
    const upgraded = upgradeMeter(OLD_METER);
    expect(upgraded.cloud).toBe(2);
    expect(upgraded.onDevice).toBe(21);
    expect(upgraded.byTask).toEqual(OLD_METER.byTask);
  });

  it('drops the old cloud average, which mixed voice lines with model calls, and keeps the on-device one', () => {
    const upgraded = upgradeMeter(OLD_METER);
    expect(upgraded.avgCloudMs).toBeNull();
    expect(upgraded.avgOnDeviceMs).toBe(1650);
    expect(upgraded).not.toHaveProperty('voice');
  });

  it('keeps the cloud average of an old meter that had no voice lines in it', () => {
    const silent = {
      onDevice: 3, cloud: 2, rule: 0, avgOnDeviceMs: 900, avgCloudMs: 5000,
      byTask: { reviewCode: { onDevice: 0, cloud: 2, rule: 0 } },
    } as unknown as MeterSnapshot;
    expect(upgradeMeter(silent)).toBe(silent);
  });

  it('returns a meter with the voice already apart, or with no voice at all, as the same object', () => {
    expect(upgradeMeter(VOICE_METER)).toBe(VOICE_METER);
    expect(upgradeMeter(EMPTY_METER)).toBe(EMPTY_METER);
    const current: MeterSnapshot = { ...EMPTY_METER, cloud: 3, byTask: { interviewerAct: { onDevice: 0, cloud: 3 } } };
    expect(upgradeMeter(current)).toBe(current);
  });

  it('never produces a negative or broken count from a damaged record', () => {
    const damaged = { onDevice: 1, cloud: 2, rule: 0, byTask: { speak: { cloud: 50 } } } as unknown as MeterSnapshot;
    expect(upgradeMeter(damaged)).toMatchObject({ cloud: 0, avgCloudMs: null });

    const noTasks = { onDevice: 1, cloud: 2, rule: 0, avgCloudMs: 700 } as unknown as MeterSnapshot;
    expect(upgradeMeter(noTasks)).toBe(noTasks);

    // Nothing to take out: left as it is (the report reads a damaged count as 0).
    const junk = { cloud: 'many', byTask: { speak: { cloud: Number.NaN } } } as unknown as MeterSnapshot;
    expect(upgradeMeter(junk)).toBe(junk);
  });
});

describe('upgradeRecord', () => {
  it('leaves a record without a report, or with a current one, as the same object', () => {
    const pending = record('a', undefined);
    const current = record('b', VOICE_METER);
    expect(upgradeRecord(pending)).toBe(pending);
    expect(upgradeRecord(current)).toBe(current);
  });

  it('upgrades the report\'s meter without touching the stored object', () => {
    const old = record('a', OLD_METER);
    const upgraded = upgradeRecord(old);
    expect(upgraded.report?.hybrid.cloud).toBe(2);
    expect(old.report?.hybrid).toBe(OLD_METER);
    expect((OLD_METER as { voice?: number }).voice).toBeUndefined();
    expect(upgraded.lines).toBe(old.lines);
  });

  it('survives a report with no meter at all', () => {
    const broken = record('a', undefined);
    broken.report = { id: 'a' } as unknown as Report;
    expect(upgradeRecord(broken)).toBe(broken);
  });
});

describe('local archive: sessions saved by an earlier build', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
  });

  it('come back in the current shape from getSession and listSessions', async () => {
    const archive = createLocalArchiveWith({ name: 'upgrade-test' });
    await archive.saveSession(record('old', OLD_METER, 1_000));
    await archive.saveSession(record('later', VOICE_METER, 2_000));
    await archive.saveSession(record('pending', undefined, 3_000));

    const one = await archive.getSession('old');
    expect(one?.report?.hybrid).toMatchObject({ onDevice: 21, cloud: 2, avgCloudMs: null });

    const all = await archive.listSessions();
    expect(all.map((r) => r.id)).toEqual(['pending', 'later', 'old']);
    expect(all.map((r) => r.report?.hybrid.cloud)).toEqual([undefined, 2, 2]);
    expect(all[1]?.report?.hybrid).toEqual(VOICE_METER);
  });
});
