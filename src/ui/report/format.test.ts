import { describe, expect, it } from 'vitest';
import { DEFAULT_STYLE } from '@/contracts';
import { CLOUD_REPORT_A, CLOUD_REPORT_B, LINES_A, PAYLOAD_A, at } from './fixtures';
import {
  averageScore, belowPassMark, checklistRows, clampScore, nearestLine, onDeviceShare, percent, styleLabel,
  taskRows, testsLine, versionPassed,
} from './format';
import { formatBytes, summarisePayload } from './payload';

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
    expect(rows[0]).toMatchObject({ task: 'classifyUtterance', onDevice: 13, cloud: 0, rule: 2 });
    expect(rows.map((r) => r.task)).not.toContain('generateProblem');
    expect(rows.find((r) => r.task === 'finalReport')).toMatchObject({ cloud: 1, label: 'Writing this report' });
  });
});

describe('solution lines', () => {
  const [v1, v2, v3] = CLOUD_REPORT_B.solutions;

  it('says what the hidden tests found', () => {
    expect(testsLine(v1!)).toBe('11 / 12 hidden tests passed · too slow on the large input');
    expect(testsLine(v2!)).toBe('11 / 12 hidden tests passed · first failing case: "abba": expected 2, got 3');
    expect(testsLine(v3!)).toBe('12 / 12 hidden tests passed');
    expect(testsLine({ ...v3!, passed: 0, total: 0, firstFail: 'SyntaxError on line 3' })).toBe('The hidden tests could not run · SyntaxError on line 3');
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

describe('summarisePayload', () => {
  const summary = summarisePayload(PAYLOAD_A);

  it('counts what the payload really carries', () => {
    const spoken = LINES_A.filter((l) => l.who !== 'system');
    expect(summary.transcriptLines).toBe(spoken.length);
    expect(summary.yours).toBe(spoken.filter((l) => l.who === 'you').length);
    expect(summary.interviewers).toBe(spoken.filter((l) => l.who === 'interviewer').length);
    expect(summary.versions).toBe(1);
    expect(summary.codeLines).toBe(10);
    expect(summary.tips).toBe(1);
    expect(summary.hasSelfAssessment).toBe(true);
    expect(summary.checklist).toHaveLength(7);
  });

  it('prints the exact object and its size', () => {
    expect(JSON.parse(summary.json)).toEqual(PAYLOAD_A);
    expect(summary.bytes).toBe(new TextEncoder().encode(JSON.stringify(PAYLOAD_A)).length);
    expect([formatBytes(840), formatBytes(12600), formatBytes(3 * 1024 * 1024)]).toEqual(['840 bytes', '12.3 KB', '3.0 MB']);
  });

  it('does not invent checklist items the payload leaves out', () => {
    const partial = summarisePayload({ ...PAYLOAD_A, checklist: PAYLOAD_A.checklist.slice(0, 2), selfAssessment: null });
    expect(partial.checklist.map((r) => r.item)).toEqual(['clarify', 'approach']);
    expect(partial.hasSelfAssessment).toBe(false);
  });
});
