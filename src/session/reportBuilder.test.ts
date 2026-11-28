import { describe, expect, it } from 'vitest';
import { CHECK_ITEMS, EMPTY_METER } from '@/contracts';
import type { CoachTip, ReportAi, TranscriptLine } from '@/contracts';
import { buildRecord } from './record';
import {
  buildReportInput, checklistRows, howToSayEntries, mergeCloudReport,
} from './reportBuilder';
import type { ReportFacts } from './reportBuilder';
import { CLOUD_REPORT } from './testkit/fakes';
import { TEST_PROBLEM } from './testkit/problem';

function line(id: string, t: number, who: TranscriptLine['who'], text: string): TranscriptLine {
  return { id, t, who, text, tag: null, source: null, latencyMs: null, hintLevel: null, typed: false };
}

function tip(id: string, partial: Partial<CoachTip>): CoachTip {
  return { id, t: 10, kind: 'tip', said: 'x', zh: null, better: 'y', alts: [], why: null, source: 'on_device', ...partial };
}

function facts(partial: Partial<ReportFacts> = {}): ReportFacts {
  return {
    id: 'session-1',
    problem: TEST_PROBLEM,
    startedAt: 1_800_000_000_000,
    durationSec: 660,
    style: { format: 'google', strictness: 'strict', allowRun: true },
    lines: [
      line('l1', 5, 'interviewer', 'Here is the problem.'),
      line('l2', 65, 'you', 'Can the string be empty?'),
      line('l3', 66, 'interviewer', 'Yes, return 0.'),
      line('l5', 460, 'system', "I'm done · hidden tests ran silently in your browser"),
    ],
    checklist: {
      clarify: { at: 65, by: 'candidate', detail: 'you asked' },
      approach: { at: 160, by: 'candidate', detail: 'sliding window' },
      hintsUsed: 1,
      stuckSec: 0,
    },
    versions: [{
      version: 1, atSec: 460, code: 'def f(): pass', passed: 12, total: 12, tooSlow: false, firstFail: null,
      label: 'Sliding window · O(n) time, O(k) space',
    }],
    followUps: ['What if each character may appear at most twice?'],
    tips: [
      tip('t1', { said: 'remember the place', better: 'store the last index', why: 'more natural' }),
      tip('t2', { kind: 'howto', said: null, zh: '左边界', better: 'the left edge', alts: ['the left side'], t: 310 }),
      tip('t4', { said: 'remember the place', better: 'keep the last index' }),
    ],
    meter: { ...EMPTY_METER, onDevice: 15, cloud: 1, byTask: { reviewCode: { onDevice: 0, cloud: 1 } } },
    selfAssessment: 'I think it went well.',
    ...partial,
  };
}

describe('report payload', () => {
  it('is exactly the conversation, checklist, versions and phrasing tips: no system notes, no how-to-say cards', () => {
    const payload = buildReportInput(facts());
    expect(payload.transcript).toEqual([
      { t: 5, who: 'interviewer', text: 'Here is the problem.' },
      { t: 65, who: 'you', text: 'Can the string be empty?' },
      { t: 66, who: 'interviewer', text: 'Yes, return 0.' },
    ]);
    expect(payload.checklist.map((c) => c.item)).toEqual([...CHECK_ITEMS]);
    expect(payload.checklist[2]).toEqual({ item: 'complexity', state: null });
    expect(payload.hintsUsed).toBe(1);
    expect(payload.solutions).toEqual([{
      version: 1, atSec: 460, code: 'def f(): pass', passed: 12, total: 12, tooSlow: false, firstFail: null,
    }]);
    // Every phrasing tip, shown or not; how-to-say cards stay on the device.
    expect(payload.tips).toEqual([
      { said: 'remember the place', better: 'store the last index' },
      { said: 'remember the place', better: 'keep the last index' },
    ]);
    expect(JSON.stringify(payload)).not.toMatch(/左边界|hidden tests ran/);
    expect(payload.selfAssessment).toBe('I think it went well.');
    expect(Object.keys(payload).sort()).toEqual([
      'checklist', 'durationSec', 'hintsUsed', 'problem', 'selfAssessment', 'solutions', 'style', 'tips', 'transcript',
    ]);
    expect(payload.problem).toEqual({ title: TEST_PROBLEM.title, statement: TEST_PROBLEM.statement });
  });
});

describe('the report', () => {
  const sent = () => facts();

  it("is the model's scores and coaching as written, with every fact from the session", () => {
    const report = mergeCloudReport(CLOUD_REPORT, sent());
    expect(report).toMatchObject({
      id: 'session-1', problemId: TEST_PROBLEM.id, problemTitle: TEST_PROBLEM.title, source: 'cloud',
      startedAt: 1_800_000_000_000, durationSec: 660, hintsUsed: 1,
      summary: 'A strong session.', nextTime: 'Try a harder problem.',
      nativeWalkthrough: CLOUD_REPORT.nativeWalkthrough, sayItBetter: CLOUD_REPORT.sayItBetter,
      followUps: ['What if each character may appear at most twice?'],
      selfAssessment: 'I think it went well.',
    });
    expect(report.scores).toEqual(CLOUD_REPORT.scores);
    expect(report.solutions[0]?.label).toBe('Sliding window · O(n) time, O(k) space');
    expect(report.howToSay).toEqual([
      { zh: '左边界', en: 'the left edge', alts: ['the left side'], atSec: 310 },
    ]);
    expect(report.checklist).toEqual(checklistRows(sent().checklist));
    expect(report.checklist[0]).toEqual({ item: 'clarify', label: 'Clarified the problem', state: sent().checklist.clarify });
    expect(report.hybrid.onDevice).toBe(15);
    expect(howToSayEntries([])).toEqual([]);
  });

  it('takes no rewrite from the live tips: the model gave none, the report lists none', () => {
    const report = mergeCloudReport({ ...CLOUD_REPORT, sayItBetter: [], nativeWalkthrough: '' }, sent());
    expect(report.sayItBetter).toEqual([]);
    expect(report.nativeWalkthrough).toBe('');
  });

  it('keeps times inside the session, drops empty rewrites and caps them at five', () => {
    const scores = CLOUD_REPORT.scores.map((s, i) => (i === 0 ? { ...s, atSec: 99_999 } : i === 1 ? { ...s, atSec: -5 } : s));
    const rewrites = [{ said: 'a', better: '', why: null }, ...Array.from({ length: 7 }, (_, i) => ({ said: `p${i}`, better: `b${i}`, why: '' }))];
    const report = mergeCloudReport({ ...CLOUD_REPORT, scores, sayItBetter: rewrites }, sent());
    expect(report.scores[0]?.atSec).toBe(660);
    expect(report.scores[1]?.atSec).toBe(0);
    expect(report.sayItBetter).toHaveLength(5);
    expect(report.sayItBetter[0]).toEqual({ said: 'p0', better: 'b0', why: null });
  });

  it('an answer without every score or without a summary is not a report (the screen offers Retry)', () => {
    const missing = { ...CLOUD_REPORT, scores: CLOUD_REPORT.scores.filter((s) => s.dimension !== 'verify') };
    expect(() => mergeCloudReport(missing, sent())).toThrow(/verify/);
    expect(() => mergeCloudReport({ ...CLOUD_REPORT, summary: '  ' }, sent())).toThrow(/summary/);
    expect(() => mergeCloudReport({} as ReportAi, sent())).toThrow();
  });
});

describe('session record', () => {
  it('copies what it stores, so later changes to the session do not rewrite history', () => {
    const f = facts();
    const report = mergeCloudReport(CLOUD_REPORT, f);
    const record = buildRecord({ facts: f, moves: [{ t: 5, move: 'opening' }], reportInput: buildReportInput(f), report });
    expect(record).toMatchObject({
      id: 'session-1', problemId: TEST_PROBLEM.id, problemTitle: TEST_PROBLEM.title, startedAt: 1_800_000_000_000,
      durationSec: 660, style: f.style, checklist: f.checklist, moves: [{ t: 5, move: 'opening' }], report,
    });
    expect(record.lines).toEqual(f.lines);
    expect(record.tips).toEqual(f.tips);
    expect(record.versions).toEqual(f.versions);
    const first = f.lines[0];
    if (first) first.text = 'changed later';
    f.versions.length = 0;
    expect(record.lines[0]?.text).toBe('Here is the problem.');
    expect(record.versions).toHaveLength(1);
  });
});
