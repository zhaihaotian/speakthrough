import { describe, expect, it } from 'vitest';
import { CHECK_ITEMS, DIMENSIONS, EMPTY_METER } from '@/contracts';
import type { CoachTip, MeterSnapshot, ReportAi, TranscriptLine } from '@/contracts';
import { buildRecord } from './record';
import {
  buildCloudNote, buildLocalReport, buildReportInput, checklistRows, cloudModeCalls, howToSayEntries, mergeCloudReport,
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
      tip('t5', { said: '(90 seconds of silence)', better: 'Let me think about this for a moment.', source: 'rule' }),
    ],
    meter: { ...EMPTY_METER, onDevice: 15, cloud: 1, byTask: { reviewCode: { onDevice: 0, cloud: 1, rule: 0 } } },
    selfAssessment: 'I think it went well.',
    cloud: { reviewedVersions: [1], unansweredReviews: [], report: 'none', speech: 'device', cloudVoiceLines: 0 },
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
      { said: '(90 seconds of silence)', better: 'Let me think about this for a moment.' },
    ]);
    expect(JSON.stringify(payload)).not.toMatch(/左边界|shrink the window|hidden tests ran/);
    expect(payload.selfAssessment).toBe('I think it went well.');
    expect(Object.keys(payload).sort()).toEqual([
      'checklist', 'durationSec', 'hintsUsed', 'problem', 'selfAssessment', 'solutions', 'style', 'tips', 'transcript',
    ]);
    expect(payload.problem).toEqual({ title: TEST_PROBLEM.title, statement: TEST_PROBLEM.statement });
  });
});

describe('local report', () => {
  it('is built by rules, with local facts and no cloud-only sections', () => {
    const report = buildLocalReport(facts());
    expect(report).toMatchObject({
      id: 'session-1', problemId: TEST_PROBLEM.id, problemTitle: TEST_PROBLEM.title, source: 'local',
      startedAt: 1_800_000_000_000, durationSec: 660, hintsUsed: 1, nativeWalkthrough: '',
      followUps: ['What if each character may appear at most twice?'],
      selfAssessment: 'I think it went well.',
      summary: 'You covered 2 of 7 checklist items, 2 of them without being asked. Your final version passed all 12 hidden tests.',
    });
    expect(report.scores.map((s) => s.dimension)).toEqual([...DIMENSIONS]);
    expect(report.scores.every((s) => s.score >= 1 && s.score <= 4 && s.evidence !== '')).toBe(true);
    // Rewrites: one per phrase, and the silence card is not a rewrite.
    expect(report.sayItBetter).toEqual([{ said: 'remember the place', better: 'store the last index', why: 'more natural' }]);
    expect(report.howToSay).toEqual([
      { zh: '左边界', en: 'the left edge', alts: ['the left side'], atSec: 310 },
      { zh: 'shrink the window', en: 'shrink the window', alts: [], atSec: 300 },
    ]);
    expect(report.checklist).toEqual(checklistRows(facts().checklist));
    expect(report.checklist[0]).toEqual({ item: 'clarify', label: 'Clarified the problem', state: facts().checklist.clarify });
    expect(report.hybrid.onDevice).toBe(15);
    expect(report.nextTime.length).toBeGreaterThan(10);
  });

  it('caps the rewrites at five and summarises an unfinished session honestly', () => {
    const many = Array.from({ length: 8 }, (_, i) => tip(`t${i}`, { said: `phrase ${i}`, better: `better ${i}` }));
    expect(buildLocalReport(facts({ tips: many })).sayItBetter).toHaveLength(5);
    expect(buildLocalReport(facts({ versions: [], checklist: { hintsUsed: 0, stuckSec: 0 } })).summary)
      .toBe('None of the 7 checklist items were covered. No finished version was tested.');
    expect(howToSayEntries([])).toEqual([]);
  });
});

describe('cloud note', () => {
  const meter = (cloudCalls: number): MeterSnapshot => ({
    ...EMPTY_METER, byTask: { classifyUtterance: { onDevice: 0, cloud: cloudCalls, rule: 2 }, reviewCode: { onDevice: 0, cloud: 1, rule: 0 } },
  });

  it('lists exactly what was sent', () => {
    expect(buildCloudNote(facts())).toBe(
      'Sent to the cloud: one complexity check of v1 (your code and the problem). '
      + 'The hidden notes came with the problem bank. Your code ran in this browser. '
      + 'Your voice was transcribed on this computer and the audio was never uploaded.',
    );
    const everything = buildCloudNote(facts({
      meter: meter(40),
      cloud: { reviewedVersions: [3, 1, 3], unansweredReviews: [3, 2], report: 'sent', speech: 'browser-cloud', cloudVoiceLines: 9 },
      problem: { ...TEST_PROBLEM, source: 'pasted' },
    }));
    expect(everything).toContain('2 complexity checks (v1, v3: your code and the problem)');
    expect(everything).toContain('a complexity check of v2 that got no answer and may not have arrived');
    expect(everything).toContain('the report request you approved (transcript');
    expect(everything).toContain('40 interviewer and coaching calls with what you said, typed or wrote');
    // Wave 5 (ui-review note, m5): cloud mode also covers a model that is only not ready yet.
    expect(everything).toContain('because this computer had no ready on-device model (cloud mode)');
    expect(everything).toContain("the text of the interviewer's lines, to be read aloud by a cloud voice");
    expect(everything).toContain("transcribed by your browser's online speech service");
    expect(everything).toContain('written by a cloud model when you added it');
    expect(everything).not.toContain('never uploaded');
  });

  it('says so when nothing was sent, and makes no claim about a microphone that never listened', () => {
    const note = buildCloudNote(facts({
      cloud: { reviewedVersions: [], unansweredReviews: [], report: 'none', speech: 'none', cloudVoiceLines: 0 },
    }));
    expect(note).toBe('Nothing you said, typed or wrote was sent to a cloud model in this session. '
      + 'The hidden notes came with the problem bank. Your code ran in this browser.');
  });

  it('does not claim that a request without an answer arrived, nor that it did not', () => {
    const note = buildCloudNote(facts({
      cloud: { reviewedVersions: [], unansweredReviews: [1, 2], report: 'unanswered', speech: 'device', cloudVoiceLines: 0 },
    }));
    expect(note).toContain('Sent to the cloud: 2 complexity checks of v1, v2 that got no answer and may not have arrived');
    expect(note).toContain('a report request you approved, which got no answer and may not have arrived');
  });

  it('counts cloud-mode calls from the meter: on-device tasks that the cloud answered', () => {
    expect(cloudModeCalls(meter(0))).toBe(0);
    expect(cloudModeCalls(meter(7))).toBe(7);
    expect(cloudModeCalls(EMPTY_METER)).toBe(0);
  });
});

describe('merging the cloud report', () => {
  it("keeps the model's scores and coaching and fills every fact locally", () => {
    const report = mergeCloudReport(CLOUD_REPORT, facts({
      cloud: { reviewedVersions: [1], unansweredReviews: [], report: 'sent', speech: 'device', cloudVoiceLines: 0 },
    }));
    expect(report).toMatchObject({
      source: 'cloud', summary: 'A strong session.', nextTime: 'Try a harder problem.',
      nativeWalkthrough: CLOUD_REPORT.nativeWalkthrough, sayItBetter: CLOUD_REPORT.sayItBetter,
      id: 'session-1', hintsUsed: 1, durationSec: 660,
    });
    expect(report.scores).toEqual(CLOUD_REPORT.scores);
    expect(report.solutions[0]?.label).toBe('Sliding window · O(n) time, O(k) space');
    expect(report.cloudNote).toContain('the report request you approved');
  });

  it('repairs a sloppy answer: missing or duplicate dimensions, scores out of range, empty text', () => {
    const local = buildLocalReport(facts());
    const sloppy = {
      scores: [
        { dimension: 'solve', score: 9, evidence: '  ', atSec: 99_999 },
        { dimension: 'solve', score: 1, evidence: 'duplicate', atSec: 1 },
        { dimension: 'code', score: 0, evidence: 'Code evidence.', atSec: -5 },
        { dimension: 'verify', score: 2.6, evidence: 'Verify evidence.', atSec: 'soon' },
        { dimension: 'made-up', score: 3, evidence: 'ignored', atSec: null },
      ],
      summary: '',
      sayItBetter: [{ said: 'a', better: '' }, { said: 'b', better: 'c', why: '' }],
      nativeWalkthrough: undefined,
      nextTime: '   ',
    } as unknown as ReportAi;

    const report = mergeCloudReport(sloppy, facts());
    expect(report.scores.map((s) => s.dimension)).toEqual([...DIMENSIONS]);
    expect(report.scores.map((s) => s.score)).toEqual([local.scores[0]?.score, 4, 1, 3, local.scores[4]?.score]);
    expect(report.scores[1]).toMatchObject({ evidence: local.scores[1]?.evidence, atSec: 660 });
    expect(report.scores[2]).toMatchObject({ evidence: 'Code evidence.', atSec: 0 });
    expect(report.scores[3]?.atSec).toBeNull();
    expect(report.summary).toBe(local.summary);
    expect(report.nextTime).toBe(local.nextTime);
    expect(report.nativeWalkthrough).toBe('');
    expect(report.sayItBetter).toEqual([{ said: 'b', better: 'c', why: null }]);
    expect(mergeCloudReport({} as ReportAi, facts()).scores).toEqual(local.scores);
  });
});

describe('session record', () => {
  it('copies what it stores, so later changes to the session do not rewrite history', () => {
    const f = facts();
    const report = buildLocalReport(f);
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
