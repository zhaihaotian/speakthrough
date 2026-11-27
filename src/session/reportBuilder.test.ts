import { describe, expect, it } from 'vitest';
import { CHECK_ITEMS, EMPTY_METER } from '@/contracts';
import type { CoachTip, MeterSnapshot, ReportAi, TranscriptLine } from '@/contracts';
import { buildRecord } from './record';
import {
  buildCloudNote, buildReportInput, checklistRows, howToSayEntries, mergeCloudReport,
} from './reportBuilder';
import type { ReportFacts } from './reportBuilder';
import { CLOUD_REPORT } from './testkit/fakes';
import { TEST_PROBLEM } from './testkit/problem';

function line(id: string, t: number, who: TranscriptLine['who'], text: string): TranscriptLine {
  return { id, t, who, text, tag: null, source: null, latencyMs: null, hintLevel: null, askChip: false, typed: false };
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
      line('l4', 300, 'you', 'How do you say shrink the window in English?'),
      line('l5', 460, 'system', "I'm done · hidden tests ran silently in your browser"),
    ],
    privateLineIds: new Set(['l4']),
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
      tip('t3', { kind: 'howto', said: 'shrink the window', zh: null, better: 'shrink the window', t: 300 }),
      tip('t4', { said: 'remember the place', better: 'keep the last index' }),
    ],
    meter: { ...EMPTY_METER, onDevice: 15, cloud: 1, byTask: { reviewCode: { onDevice: 0, cloud: 1 } } },
    selfAssessment: 'I think it went well.',
    cloud: { reviewedVersions: [1], unansweredReviews: [], report: 'none', cloudVoiceLines: 0 },
    ...partial,
  };
}

describe('report payload', () => {
  it('is exactly the conversation, checklist, versions and phrasing tips: no system notes, no help requests', () => {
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
    expect(JSON.stringify(payload)).not.toMatch(/左边界|shrink the window|hidden tests ran/);
    expect(payload.selfAssessment).toBe('I think it went well.');
    expect(Object.keys(payload).sort()).toEqual([
      'checklist', 'durationSec', 'hintsUsed', 'problem', 'selfAssessment', 'solutions', 'style', 'tips', 'transcript',
    ]);
    expect(payload.problem).toEqual({ title: TEST_PROBLEM.title, statement: TEST_PROBLEM.statement });
  });
});

describe('cloud note', () => {
  const meter = (turns: number): MeterSnapshot => ({
    ...EMPTY_METER, byTask: { interviewerAct: { onDevice: 0, cloud: turns }, reviewCode: { onDevice: 0, cloud: 1 } },
  });

  it('lists exactly what was sent', () => {
    expect(buildCloudNote(facts())).toBe(
      'Sent to the cloud: one complexity check of v1 (your code and the problem). '
      + 'The hidden notes came with the problem bank. Your code ran in this browser.',
    );
    const everything = buildCloudNote(facts({
      meter: meter(40),
      cloud: { reviewedVersions: [3, 1, 3], unansweredReviews: [3, 2], report: 'sent', cloudVoiceLines: 9 },
      problem: { ...TEST_PROBLEM, source: 'pasted' },
    }));
    expect(everything).toContain('40 interviewer calls (what you said, your code and the test results)');
    expect(everything).toContain('2 complexity checks (v1, v3: your code and the problem)');
    expect(everything).toContain('a complexity check of v2 that got no answer and may not have arrived');
    expect(everything).toContain('the report request (transcript');
    expect(everything).toContain("the text of the interviewer's lines, to be read aloud by a cloud voice");
    expect(everything).toContain('written by a cloud model when you added it');
    expect(everything).not.toMatch(/never (uploaded|leaves)/);
  });

  it('lists nothing when nothing was sent', () => {
    const note = buildCloudNote(facts({
      cloud: { reviewedVersions: [], unansweredReviews: [], report: 'none', cloudVoiceLines: 0 },
    }));
    expect(note).toBe('The hidden notes came with the problem bank. Your code ran in this browser.');
  });

  it('does not claim that a request without an answer arrived, nor that it did not', () => {
    const note = buildCloudNote(facts({
      cloud: { reviewedVersions: [], unansweredReviews: [1, 2], report: 'unanswered', cloudVoiceLines: 0 },
    }));
    expect(note).toContain('Sent to the cloud: 2 complexity checks of v1, v2 that got no answer and may not have arrived');
    expect(note).toContain('a report request, which got no answer and may not have arrived');
  });

});

describe('the report', () => {
  const sent = () => facts({ cloud: { reviewedVersions: [1], unansweredReviews: [], report: 'sent', cloudVoiceLines: 0 } });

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
      { zh: 'shrink the window', en: 'shrink the window', alts: [], atSec: 300 },
    ]);
    expect(report.checklist).toEqual(checklistRows(sent().checklist));
    expect(report.checklist[0]).toEqual({ item: 'clarify', label: 'Clarified the problem', state: sent().checklist.clarify });
    expect(report.hybrid.onDevice).toBe(15);
    expect(report.cloudNote).toContain('the report request (transcript');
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
