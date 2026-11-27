import { describe, expect, it } from 'vitest';
import { DEFAULT_STYLE, EMPTY_METER } from '@/contracts';
import type { MeterSnapshot } from '@/contracts';
import { CLOUD_REPORT_A, CLOUD_REPORT_B, LINES_A, at } from './fixtures';
import {
  averageScore, belowPassMark, checklistRows, clampScore, hybridCounts, hybridSentences, nearestLine, onDeviceShare,
  percent, styleLabel, taskRows, testsLine, versionPassed, voiceText,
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

  it('keeps the voice out of the per-task inference counts', () => {
    expect(CLOUD_REPORT_B.hybrid.byTask.speak).toEqual({ onDevice: 0, cloud: 14 });
    const rows = taskRows(CLOUD_REPORT_B.hybrid);
    expect(rows.map((r) => r.task)).not.toContain('speak');
    // What is left in the cloud column adds up to the cloud badge.
    expect(rows.reduce((sum, r) => sum + r.cloud, 0)).toBe(CLOUD_REPORT_B.hybrid.cloud);
  });

  it('reads the voice apart from cloud inference', () => {
    const counts = hybridCounts(CLOUD_REPORT_B.hybrid);
    expect(counts).toEqual({
      onDevice: 22, cloud: 16, voice: 14, avgOnDeviceMs: 600, avgCloudMs: 1400, avgVoiceMs: 800,
    });
    expect(voiceText(counts)).toBe('14 voice lines · avg 0.8s to first audio');
    expect(voiceText({ ...counts, voice: 1, avgVoiceMs: null })).toBe('1 voice line');
    expect(hybridSentences(counts)).toEqual([
      '58% of the AI model calls ran on this device.',
      "A cloud voice read 14 of the interviewer's lines aloud; that is counted on its own, not as cloud inference.",
    ]);
  });

  it('says so when no model was called, with or without a voice', () => {
    expect(hybridSentences(hybridCounts(EMPTY_METER))).toEqual(['No AI model calls were recorded for this session.']);
    const voiceOnly = hybridCounts({ ...EMPTY_METER, voice: 1, avgVoiceMs: 900, byTask: { speak: { onDevice: 0, cloud: 1 } } });
    expect(hybridSentences(voiceOnly)).toEqual([
      'No AI model calls were recorded for this session.',
      "A cloud voice read 1 of the interviewer's lines aloud; that is counted on its own, not as cloud inference.",
    ]);
  });

  it('splits the voice out of a snapshot saved before it was counted apart', () => {
    // The first real run: 11 "cloud" calls, of which 9 were spoken lines.
    const saved = {
      onDevice: 21, cloud: 11, rule: 4, avgOnDeviceMs: 1600, avgCloudMs: 1400,
      byTask: {
        classifyUtterance: { onDevice: 21, cloud: 0, rule: 4 },
        reviewCode: { onDevice: 0, cloud: 1, rule: 0 },
        finalReport: { onDevice: 0, cloud: 1, rule: 0 },
        speak: { onDevice: 0, cloud: 9, rule: 0 },
      },
    } as unknown as MeterSnapshot;
    const counts = hybridCounts(saved);
    expect(counts).toMatchObject({ onDevice: 21, cloud: 2, voice: 9, avgOnDeviceMs: 1600 });
    // The saved cloud average mixed voice and inference: it is dropped, not shown as if it were inference.
    expect(counts.avgCloudMs).toBeNull();
    expect(counts.avgVoiceMs).toBeNull();
    expect(percent(onDeviceShare(counts.onDevice, counts.cloud) ?? -1)).toBe('91%');
    // Without spoken lines there is nothing to split, and the average stands.
    const quiet = hybridCounts({ ...saved, cloud: 2, byTask: {} } as unknown as MeterSnapshot);
    expect(quiet).toMatchObject({ cloud: 2, voice: 0, avgCloudMs: 1400 });
  });

  it('never shows a number the snapshot does not hold', () => {
    const odd = { onDevice: Number.NaN, cloud: -3, voice: undefined, avgOnDeviceMs: 'fast', avgCloudMs: Infinity, byTask: undefined };
    expect(hybridCounts(odd as unknown as MeterSnapshot)).toEqual({
      onDevice: 0, cloud: 0, voice: 0, avgOnDeviceMs: null, avgCloudMs: null, avgVoiceMs: null,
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
  it('describes the interview settings without naming a company', () => {
    expect(styleLabel(DEFAULT_STYLE)).toBe('strict interviewer · one problem in 45 minutes');
    expect(styleLabel({ format: 'practice', strictness: 'collaborative', allowRun: false }))
      .toBe('collaborative interviewer · untimed practice · no Run button');
    for (const format of ['google', 'meta', 'practice'] as const) {
      expect(styleLabel({ ...DEFAULT_STYLE, format })).not.toMatch(/google|meta/i);
    }
  });

  it('always yields the seven checklist rows in the fixed order', () => {
    const rows = checklistRows([{ item: 'verify', label: '', state: null }]);
    expect(rows.map((r) => r.item)).toEqual(['clarify', 'approach', 'complexity', 'edgeCases', 'verify', 'hiddenTests', 'followUp']);
    expect(rows[4]).toEqual({ item: 'verify', label: 'Traced or tested by hand', state: null });
  });
});

