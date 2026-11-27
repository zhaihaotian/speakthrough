// The evidence fixture is well-formed: times in order, every segment in one turn, the code and the
// judge facts agree with each other and with the problem bank, nothing uncleaned.

import { describe, expect, it } from 'vitest';
import { getProblem } from '@/content';
import {
  CODE_AT_464_NO_COLON, CODE_V1, CODE_V2, CRASH_V1, CRASH_V2, EVIDENCE_OPENING, EVIDENCE_PROBLEM_ID,
  EVIDENCE_SEGMENTS, EVIDENCE_TURNS, EVIDENCE_ZH_HOLD, JUDGE_V1, JUDGE_V2, SCRIPTED_REPLIES, SUMMARY_V1, SUMMARY_V2,
  scriptedReply,
} from './evidenceCoinChange';

const lines = (code: string): string[] => code.replace(/\n$/, '').split('\n');

describe('evidence replay fixture', () => {
  it('segments are in time order and do not overlap', () => {
    let previous = 0;
    for (const s of EVIDENCE_SEGMENTS) {
      expect(s.startedAt, s.draft).toBeGreaterThanOrEqual(previous);
      expect(s.endedAt, s.draft).toBeGreaterThan(s.startedAt);
      expect(s.draft.trim(), 'draft').not.toBe('');
      expect(s.heard.trim(), 'heard').not.toBe('');
      previous = s.endedAt;
    }
    expect(EVIDENCE_ZH_HOLD.endedAt).toBeGreaterThan(EVIDENCE_ZH_HOLD.startedAt);
  });

  it('every segment belongs to exactly one turn, in order', () => {
    expect(EVIDENCE_TURNS.flat()).toEqual(EVIDENCE_SEGMENTS.map((_, i) => i));
  });

  it('holds nothing uncleaned', () => {
    const text = JSON.stringify([EVIDENCE_SEGMENTS, EVIDENCE_OPENING, SCRIPTED_REPLIES]);
    expect(text).not.toMatch(/\bf+u+c+k|\bshit\b|\bdamn\b|@[a-z0-9-]+\.[a-z]/i);
  });

  it('code versions are the recorded ones, and the no-colon variant differs only on line 11', () => {
    expect(lines(CODE_V1)).toHaveLength(11);
    expect(lines(CODE_V2)).toHaveLength(13);
    const a = lines(CODE_V2);
    const b = lines(CODE_AT_464_NO_COLON);
    expect(b).toHaveLength(13);
    expect(a.map((line, i) => (line === b[i] ? null : i + 1)).filter((n) => n !== null)).toEqual([11]);
    expect(b[10]?.trimEnd().endsWith(':')).toBe(false);
  });

  it('crash facts agree with the judged code and the harness error text', () => {
    expect(lines(CODE_V1)[(CRASH_V1.line ?? 0) - 1]?.trim()).toBe(CRASH_V1.lineText);
    expect(lines(CODE_V2)[(CRASH_V2.line ?? 0) - 1]?.trim()).toBe(CRASH_V2.lineText);
    for (const [judge, crash, summary] of [[JUDGE_V1, CRASH_V1, SUMMARY_V1], [JUDGE_V2, CRASH_V2, SUMMARY_V2]] as const) {
      const fail = judge.shortestFail;
      expect(fail?.label).toBe(summary.shortestFail?.input);
      expect(fail?.expected).toBe(summary.shortestFail?.expected);
      expect(fail?.edgeId).toBe(summary.shortestFail?.edgeId);
      expect(fail?.error).toBe(`${crash.type}: ${crash.message}\n  line ${crash.line}, in coin_change`);
      expect(judge.passed).toBe(summary.passed);
      expect(judge.total).toBe(summary.total);
      expect(judge.tests.filter((t) => t.error !== null)).toHaveLength(summary.crashed ?? -1);
    }
    expect([JUDGE_V1.passed, JUDGE_V2.passed]).toEqual([0, 11]);
  });

  it('matches the problem bank: same number of hidden tests, expected values from the reference', () => {
    const problem = getProblem(EVIDENCE_PROBLEM_ID);
    expect(problem).toBeDefined();
    expect(JUDGE_V1.total).toBe(problem?.hidden.tests.length);
    const withExpected = problem?.hidden.tests.map((t, i) => [i, t.expected] as const).filter(([, e]) => e !== undefined) ?? [];
    for (const [i, expected] of withExpected) expect(JUDGE_V2.tests[i]?.expected).toBe(JSON.stringify(expected));
  });

  it('scripted replies point at real turns, stay short and quote code in backticks', () => {
    const lastOfTurn = new Set(EVIDENCE_TURNS.map((turn) => turn[turn.length - 1]));
    for (const [seg, say] of Object.entries(SCRIPTED_REPLIES)) {
      expect(lastOfTurn.has(Number(seg)), seg).toBe(true);
      expect(say.split(/\s+/).length, say).toBeLessThanOrEqual(35);
      expect(say).not.toMatch(/\bwrong\b/i);
      expect(say.replace(/`[^`]*`/g, ''), seg).not.toMatch(/\w\[|==|\]\s*[=+]/);
    }
    expect(scriptedReply(10)).toBeNull();
  });
});
