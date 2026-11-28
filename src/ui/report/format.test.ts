import { describe, expect, it } from 'vitest';
import { EMPTY_METER } from '@/contracts';
import type { MeterSnapshot } from '@/contracts';
import { CLOUD_REPORT_A, CLOUD_REPORT_B, LINES_A, at } from './fixtures';
import {
  averageScore, belowPassMark, checklistRows, clampScore, hybridCounts, hybridSentence, nearestLine, onDeviceShare,
  percent, taskRows, testsLine, versionPassed,
} from './format';

describe('nearestLine', () => {
  it('picks the line closest in time', () => {
    expect(nearestLine(LINES_A, at('02:40'))?.text).toMatch(/^I think a sliding window works/);
    expect(nearestLine(LINES_A, at('07:44'))?.text).toMatch(/^Nice, that's clean/);
    expect(nearestLine(LINES_A, 99999)?.text).toMatch(/^Thanks. Your report is ready/);
  });

  it('prefers the earlier line on a tie, and returns null without lines', () => {
    // 02:42 is two seconds from the candidate's line (02:40) and from the reply (02:44).
    expect(nearestLine(LINES_A, at('02:42'))?.who).toBe('you');
    expect(nearestLine([], 10)).toBeNull();
  });
});

describe('scores', () => {
  it('clamps anything a model might return into 0–4', () => {
    expect([clampScore(7), clampScore(-1), clampScore(2.6), clampScore(Number.NaN)]).toEqual([4, 0, 3, 0]);
  });

  it('lists the dimensions under the pass mark in display order', () => {
    expect(belowPassMark(CLOUD_REPORT_A.scores)).toEqual([]);
    const weak = CLOUD_REPORT_A.scores.map((s) => (s.dimension === 'verify' || s.dimension === 'clarify' ? { ...s, score: 1 as const } : s));
    expect(belowPassMark(weak)).toEqual(['clarify', 'verify']);
  });

  it('averages only real scores', () => {
    expect(averageScore([4, 4, 4, 4, 3])).toBeCloseTo(3.8);
    expect(averageScore([4, 0, 2])).toBe(3);
    expect(averageScore([0, 0])).toBeNull();
  });
});

describe('hybrid numbers', () => {
  it('computes the on-device share of model calls', () => {
    expect(percent(onDeviceShare(15, 2) ?? -1)).toBe('88%');
    expect(onDeviceShare(0, 31)).toBe(0);
    expect(onDeviceShare(0, 0)).toBeNull();
  });

  it('lists per-task counts busiest first and skips tasks that never ran', () => {
    const rows = taskRows(CLOUD_REPORT_B.hybrid);
    expect(rows[0]).toEqual({ task: 'hearTurn', label: 'Hearing your words from the audio', onDevice: 13, cloud: 0 });
    expect(rows.map((r) => r.task)).not.toContain('generateProblem');
    expect(rows.find((r) => r.task === 'finalReport')).toMatchObject({ cloud: 1, label: 'Writing this report' });
  });

  it('lists the tasks with their own labels and only what the meter recorded', () => {
    const hybrid: MeterSnapshot = {
      ...EMPTY_METER, onDevice: 28, cloud: 20,
      byTask: {
        interviewerAct: { onDevice: 0, cloud: 20 },
        hearTurn: { onDevice: 22, cloud: 0 },
        polishEnglish: { onDevice: 6, cloud: 0 },
      },
    };
    expect(taskRows(hybrid)).toEqual([
      { task: 'hearTurn', label: 'Hearing your words from the audio', onDevice: 22, cloud: 0 },
      { task: 'interviewerAct', label: "The interviewer's replies, one per turn", onDevice: 0, cloud: 20 },
      { task: 'polishEnglish', label: 'English tips', onDevice: 6, cloud: 0 },
    ]);
  });

  it('puts the live turn tasks first when calls tie', () => {
    const one = { onDevice: 1, cloud: 0 };
    const hybrid: MeterSnapshot = {
      ...EMPTY_METER, byTask: { refineTurn: one, hearTurn: one, reviewCode: { onDevice: 0, cloud: 1 }, interviewerAct: { onDevice: 0, cloud: 1 } },
    };
    expect(taskRows(hybrid).map((r) => r.task)).toEqual(['interviewerAct', 'hearTurn', 'refineTurn', 'reviewCode']);
  });

  it('ignores tasks of a report saved by an earlier version that no longer exist', () => {
    const saved = { ...EMPTY_METER, byTask: { classifyUtterance: { onDevice: 9, cloud: 0, rule: 2 }, hearTurn: { onDevice: 1, cloud: 0 } } } as unknown as MeterSnapshot;
    expect(taskRows(saved).map((r) => r.task)).toEqual(['hearTurn']);
  });

  it('reads the totals and the share over on-device and cloud calls', () => {
    const counts = hybridCounts(CLOUD_REPORT_B.hybrid);
    expect(counts).toEqual({ onDevice: 22, cloud: 16, avgOnDeviceMs: 600, avgCloudMs: 1400 });
    expect(hybridSentence(counts)).toBe('58% of the AI model calls ran on this device.');
    // The cloud column adds up to the cloud badge.
    expect(taskRows(CLOUD_REPORT_B.hybrid).reduce((sum, r) => sum + r.cloud, 0)).toBe(CLOUD_REPORT_B.hybrid.cloud);
  });

  it('says so when no model was called', () => {
    expect(hybridSentence(hybridCounts(EMPTY_METER))).toBe('No AI model calls were recorded for this session.');
  });

  it('ignores the voice fields of a snapshot saved by an older build', () => {
    // An older build counted the cloud voice in `voice` (not in `cloud`) and listed it under `speak`.
    const saved = {
      onDevice: 22, cloud: 16, voice: 14, avgOnDeviceMs: 600, avgCloudMs: 1400, avgVoiceMs: 800,
      byTask: { hearTurn: { onDevice: 22, cloud: 0 }, interviewerAct: { onDevice: 0, cloud: 16 }, speak: { onDevice: 0, cloud: 14 } },
    } as unknown as MeterSnapshot;
    const counts = hybridCounts(saved);
    expect(counts).toEqual({ onDevice: 22, cloud: 16, avgOnDeviceMs: 600, avgCloudMs: 1400 });
    expect(percent(onDeviceShare(counts.onDevice, counts.cloud) ?? -1)).toBe('58%');
    expect(taskRows(saved).map((r) => r.task)).toEqual(['hearTurn', 'interviewerAct']);
  });

  it('never shows a number the snapshot does not hold', () => {
    const odd = { onDevice: Number.NaN, cloud: -3, avgOnDeviceMs: 'fast', avgCloudMs: Infinity, byTask: undefined };
    expect(hybridCounts(odd as unknown as MeterSnapshot)).toEqual({
      onDevice: 0, cloud: 0, avgOnDeviceMs: null, avgCloudMs: null,
    });
    expect(taskRows(odd as unknown as MeterSnapshot)).toEqual([]);
  });
});

describe('solution lines', () => {
  const [v1, v2, v3] = CLOUD_REPORT_B.solutions;

  it('says what the hidden tests found', () => {
    // A correct but too-slow large test counts as passed; the version is flagged instead.
    expect(testsLine(v1!)).toBe('13 / 13 hidden tests passed · too slow on the large input');
    expect(testsLine(v2!)).toBe('9 / 13 hidden tests passed · first failing case: "abba": expected 2, got 3');
    expect(testsLine(v3!)).toBe('13 / 13 hidden tests passed');
    expect(testsLine({ ...v3!, passed: 0, total: 0, firstFail: 'the worker stopped' })).toBe('The hidden tests could not run · the worker stopped');
  });

  it('counts a version as passed only when every test passed in time', () => {
    expect([versionPassed(v1!), versionPassed(v2!), versionPassed(v3!)]).toEqual([false, false, true]);
  });
});

describe('labels', () => {
  it('always yields the seven checklist rows in the fixed order', () => {
    const rows = checklistRows([{ item: 'verify', label: '', state: null }]);
    expect(rows.map((r) => r.item)).toEqual(['clarify', 'approach', 'complexity', 'edgeCases', 'verify', 'hiddenTests', 'followUp']);
    expect(rows[4]).toEqual({ item: 'verify', label: 'Traced or tested by hand', state: null });
  });
});

