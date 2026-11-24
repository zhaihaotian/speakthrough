// The evidence replay fixture is well-formed: times in order, every segment in one turn, the code
// and the judge facts agree with each other and with the problem bank, nothing uncleaned.

import { describe, expect, it } from 'vitest';
import { getProblem } from '@/content';
import { BRAIN_INTENTS } from '@/contracts';
import {
  ACCEPTANCE, CODE_AT_464_NO_COLON, CODE_V1, CODE_V2, CRASH_V1, CRASH_V2, EVIDENCE_INTERVIEWER_ITER1, EVIDENCE_PROBLEM_ID,
  EVIDENCE_SEGMENTS, EVIDENCE_TURNS, EVIDENCE_ZH_HOLD, JUDGE_V1, JUDGE_V2, LAYER1, SCRIPTED_BRAIN, SCRIPTED_BRAIN_NO_COLON,
  SUMMARY_V1, SUMMARY_V2, SYNTAX_AT_464_NO_COLON, layer1Info, scriptedBrainTurn,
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
    const text = JSON.stringify([EVIDENCE_SEGMENTS, EVIDENCE_INTERVIEWER_ITER1, SCRIPTED_BRAIN, SCRIPTED_BRAIN_NO_COLON]);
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

  it('scripted brain turns and acceptance items point at real turns and segments', () => {
    const lastOfTurn = new Set(EVIDENCE_TURNS.map((turn) => turn[turn.length - 1]));
    for (const key of Object.keys(SCRIPTED_BRAIN)) expect(lastOfTurn.has(Number(key)), key).toBe(true);
    const ids = ACCEPTANCE.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of ACCEPTANCE) {
      expect(item.owners.length, item.id).toBeGreaterThan(0);
      for (const i of item.segments) expect(EVIDENCE_SEGMENTS[i], `${item.id}: segment ${i}`).toBeDefined();
    }
  });

  it('has a layer-1 row for every turn, and layer1Info builds it from the turn text', () => {
    const lastSegs = EVIDENCE_TURNS.map((turn) => turn[turn.length - 1] ?? -1);
    expect(Object.keys(LAYER1).map(Number).sort((a, b) => a - b)).toEqual(lastSegs);
    expect(layer1Info(2, 'draft')?.text).toBe('ok so Coins is Like how many consent will it have');
    expect(layer1Info(36, 'draft')).toBeNull();
    expect(layer1Info(25, 'heard')?.approach).toEqual({ id: 'dp-table', quality: 'optimal' });
  });

  it('scripted verdicts are complete, obey the content rules and agree with the acceptance patterns', () => {
    const all = [...Object.values(SCRIPTED_BRAIN), ...Object.values(SCRIPTED_BRAIN_NO_COLON)];
    for (const v of all) {
      if (v.act === 'reply') {
        expect(v.say, v.heard).not.toBeNull();
        expect(BRAIN_INTENTS).toContain(v.intent);
        const say = v.say ?? '';
        expect(say.split(/[.?!](?:\s|$)/).filter((x) => x.trim() !== '').length, say).toBeLessThanOrEqual(2);
        expect(say.split(/\s+/).length, say).toBeLessThanOrEqual(35);
        expect(say).not.toMatch(/\bwrong\b|\bI(?:'ll| will| am going to) (?:add|fix|change|write)/i);
      } else {
        expect(v.say).toBeNull();
      }
    }
    for (const key of Object.keys(SCRIPTED_BRAIN_NO_COLON)) expect(SCRIPTED_BRAIN[Number(key)], key).toBeDefined();
    // 12b: the no-colon variant names the line and Python's message; the parses variant never claims a syntax error.
    const noColon = scriptedBrainTurn(34, { code: 'noColon' })?.verdict.say ?? '';
    expect(noColon).toContain(`line ${SYNTAX_AT_464_NO_COLON.line}`.replace('line', 'Line'));
    expect(noColon).toContain(SYNTAX_AT_464_NO_COLON.message);
    expect(scriptedBrainTurn(34)?.verdict.say).not.toMatch(/expected ':'/);
    // Answers that differ from the expected value, or that sit on a crash, carry no agreement words.
    for (const seg of [33, 38]) expect(SCRIPTED_BRAIN[seg]?.say, String(seg)).not.toMatch(/\b(yes|right|correct|exactly|sure|good)\b/i);
    for (const item of ACCEPTANCE) {
      const last = item.segments[item.segments.length - 1];
      const turn = last === undefined ? null : scriptedBrainTurn(last, { code: item.id === '12b' ? 'noColon' : 'parses' });
      const say = turn?.verdict.say;
      if (!say) continue;
      for (const re of item.sayMatches ?? []) expect(say, `${item.id}: ${re}`).toMatch(re);
      for (const re of item.sayNever ?? []) expect(say, `${item.id}: ${re}`).not.toMatch(re);
    }
    expect(scriptedBrainTurn(10)).toBeNull();
  });

  it('ACC-M2: the scripted crash question names no single subscript (no fact says which one overflowed)', () => {
    const say = SCRIPTED_BRAIN[33]?.say ?? '';
    expect(say).not.toMatch(/i - value/);
    expect(say).toMatch(/how long is `dp`/i);
    expect(say).toMatch(/which index/i);
  });

  it('ACC-m12: every scripted reply that probes or answers ends with a question, never a command', () => {
    for (const [seg, v] of Object.entries(SCRIPTED_BRAIN)) {
      if (v.act !== 'reply' || (v.intent !== 'probe' && v.intent !== 'answerCode')) continue;
      expect(v.say, seg).toMatch(/\?$/);
    }
    expect(SCRIPTED_BRAIN[38]?.say).not.toMatch(/^Check\b/);
  });

  // Wave 4, decision 6: the voice reads a backtick span in its spoken form; code outside one is
  // read symbol by symbol ("dp bracket i"). The scripted brain quotes code as the prompt asks.
  it('decision 6: every scripted reply quotes code in backticks', () => {
    for (const [seg, v] of [...Object.entries(SCRIPTED_BRAIN), ...Object.entries(SCRIPTED_BRAIN_NO_COLON)]) {
      const outside = (v.say ?? '').replace(/`[^`]*`/g, '');
      expect(outside, seg).not.toMatch(/\w\[|==|\]\s*[=+]/);
    }
  });
});
