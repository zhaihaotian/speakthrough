// interviewerTurn: the prompt, the parse, and the CONTENT guards (acceptance item 21, AI part).

import { describe, expect, it } from 'vitest';
import type { BrainVerdict, TaskIO } from '@/contracts';
import problem from '@/content/problems/coin-change.json';
import { CODE_V1, SCRIPTED_BRAIN, SCRIPTED_BRAIN_NO_COLON } from '@/session/fixtures/evidenceCoinChange';
import { BRAIN_MOMENTS, COIN_NOTES, moment } from '../evidence/brainMoments';
import { RECORDED_REPLIES } from '../evidence/recordedBrain';
import { BadOutputError } from '../json';
import { json } from '../testing';
import { brainFewShot, FEW_SHOT_COUNT } from './brainFewShot';
import { BRAIN_INTENTS } from '@/contracts';
import { BRAIN_SYSTEM, DEVICE_KEYS, DEVICE_SYSTEM, MAX_CODE_LINES, NO_INTENT, numberCode, turnPrompt } from './brainPrompt';
import { heardChange, interviewerTurn } from './interviewerTurn';

type In = TaskIO['interviewerTurn']['in'];

/** The raw JSON a model would write for a verdict. */
function rawOf(v: BrainVerdict, patch: Record<string, unknown> = {}): string {
  return json({
    heard: v.heard, kind: v.kind, also: v.also, answersPending: v.answersPending, approachId: v.approach?.id ?? 'none',
    approachQuality: v.approach?.quality ?? 'unclear', time: v.time ?? '', space: v.space ?? '', edgeIds: v.edgeIds,
    answerValue: v.answerValue ?? '', lineRefs: v.lineRefs, act: v.act, say: v.say ?? '', intent: v.intent ?? 'none', ...patch,
  });
}

/** A reply with nothing else to say about the turn. */
function reply(say: string, patch: Record<string, unknown> = {}): string {
  return json({
    heard: '', kind: 'answer', also: [], answersPending: true, approachId: 'none', approachQuality: 'unclear', time: '', space: '',
    edgeIds: [], answerValue: '-1', lineRefs: [], act: 'reply', say, intent: 'probe', ...patch,
  });
}

const parse = (raw: string, input: In): BrainVerdict => interviewerTurn.parse(raw, input);

describe('the prompt', () => {
  it('numbers the code as "  7| …", keeping the indentation', () => {
    const numbered = numberCode(CODE_V1);
    expect(numbered.split('\n')[0]).toBe('  1| def coin_change(coins: list[int], amount: int) -> int:');
    expect(numbered).toContain('  7|         for value in coins :');
    expect(numbered).toContain(' 10|             dp[i] = min(dp[i] , dp[i - value] + 1)');
  });

  it('clips long code to 80 lines, keeping the lines the facts name', () => {
    const code = Array.from({ length: 150 }, (_, i) => `x${i + 1} = ${i + 1}`).join('\n');
    const numbered = numberCode(code, [120]);
    const shown = numbered.split('\n').filter((l) => /^\s*\d+\|/.test(l));
    expect(shown.length).toBeLessThanOrEqual(MAX_CODE_LINES);
    expect(numbered).toContain('120| x120 = 120');
    expect(numbered).toContain('  1| x1 = 1');
    expect(numbered).toContain('| …');
    const m = moment('line-11-parses');
    const named = turnPrompt({ ...m.input, code, brief: { ...m.input.brief, facts: ['Line 120 of the editor now: `x120 = 120`.'] } });
    expect(named).toContain('120| x120 = 120');
    expect(named).toContain('CODE (the editor now, 150 lines)');
  });

  it('carries the brief as plain text, the numbered code, the recent lines, the draft and the heard text', () => {
    const m = moment('forgot-minus-one');
    const text = turnPrompt(m.input);
    expect(text).toContain('Must reply: yes. May speak: yes.');
    expect(text).toContain('On coins = [2], amount = 3 (expected -1) line 10 `dp[i] = min(dp[i] , dp[i - value] + 1)` raises IndexError: list index out of range.');
    expect(text).toContain('Failing test you asked about: coins = [2], amount = 3; expected -1; their code crashes on it.');
    expect(text).toContain(' 10|             dp[i] = min(dp[i] , dp[i - value] + 1)');
    expect(text).toContain(`Draft (speech recognition): "${m.input.turn.draft}"`);
    expect(text).toContain(`Heard: "${m.input.turn.heard}"`);
    expect(text).toContain('Interviewer: ');
  });

  it('the cloud prompt holds the notes but never the reference or slow solution', () => {
    const hidden = (problem as unknown as { hidden: { referenceSolution: string; slowSolution: string } }).hidden;
    const text = interviewerTurn.buildPrompt(moment('dp-explained').input);
    expect(text).toContain('Known approaches');
    expect(text).toContain('dp-table');
    for (const solution of [hidden.referenceSolution, hidden.slowSolution]) {
      const body = solution.split('\n').filter((l) => l.trim() && !l.startsWith('def ')).slice(0, 3);
      for (const line of body) expect(text).not.toContain(line.trim());
    }
  });

  it('the device practice turns: 8 (the lead\'s device tuning), from another problem, the lean keys, valid labels', () => {
    const shots = brainFewShot();
    // Eight practice turns since the 2026-11-24 device tuning (was 4-6 with the 14-key verdict).
    expect(FEW_SHOT_COUNT).toBe(8);
    expect(shots).toHaveLength(FEW_SHOT_COUNT * 2);
    const text = JSON.stringify(shots);
    expect(text).not.toMatch(/coin|amount/i);
    expect(text).toMatch(/longest substring/i);
    const intents = new Set<string>();
    for (const shot of shots.filter((s) => s.role === 'assistant')) {
      const out = JSON.parse(String(shot.content)) as Record<string, unknown>;
      expect(Object.keys(out)).toEqual([...DEVICE_KEYS]);
      expect(typeof out.answers).toBe('boolean');
      expect([...BRAIN_INTENTS, NO_INTENT]).toContain(out.intent);
      // A silent turn says nothing and has no intent; a reply has one.
      expect(out.say === '').toBe(out.intent === NO_INTENT);
      intents.add(String(out.intent));
    }
    // Silence while thinking aloud, a constraint answer, a rephrase, a line question, "run it first", a crash probe.
    expect([...intents].sort()).toEqual(['ack', 'answer', 'answerCode', 'askComplexity', 'none', 'probe', 'rephraseLast']);
    expect(BRAIN_SYSTEM).not.toMatch(/coin/i);
    expect(DEVICE_SYSTEM).not.toMatch(/coin/i);
  });
});

describe('parse', () => {
  it('reads a full reply into a BrainVerdict; the quality follows the approach tier', () => {
    const m = moment('dp-explained');
    const v = parse(json({
      heard: m.input.turn.heard, kind: 'approach', also: ['tracing'], answersPending: true, approachId: 'dp-table', approachQuality: 'brute',
      time: 'O(n*k)', space: 'O(n)', edgeIds: ['zero-amount', 'made-up'], answerValue: '', lineRefs: [3, '3', 0], act: 'reply',
      say: 'That makes sense. What would the time and space complexity be?', intent: 'confirm',
    }), m.input);
    expect(v).toMatchObject({
      kind: 'approach', also: ['tracing'], answersPending: true, approach: { id: 'dp-table', quality: 'optimal' }, edgeIds: ['zero-amount'],
      lineRefs: [3], act: 'reply', intent: 'confirm', guardNote: null, answerValue: null,
    });
    expect(v.time).toMatch(/^O\(/);
  });

  it('unparseable output, or neither an act nor a say, is a bad output', () => {
    const m = moment('run-first');
    expect(() => parse('sure, go ahead', m.input)).toThrow(BadOutputError);
    // The lean device output has no act: a `say` alone is a reply (brain.wave4.test.ts). Without either, nothing can be read.
    expect(() => parse(json({ heard: 'hi', kind: 'answer' }), m.input)).toThrow(BadOutputError);
    expect(() => parse(json({ act: 'maybe', say: 'hi' }), m.input)).toThrow(BadOutputError);
  });

  it('silent means no words and no intent; answersPending needs an open question', () => {
    const m = moment('run-first');
    expect(parse(json({ heard: '', act: 'silent', say: 'Okay.', intent: 'ack', answersPending: true }), m.input)).toMatchObject({ act: 'silent', say: null, intent: null, answersPending: false });
    expect(parse(json({ act: 'reply', say: '' }), m.input)).toMatchObject({ act: 'silent', say: null });
  });

  it('normalises the answer value ("minus one" → "-1")', () => {
    const m = moment('definitely-minus-one');
    expect(parse(reply('Check line 5 when the amount is zero.', { answerValue: 'minus one' }), m.input).answerValue).toBe('-1');
    expect(parse(reply('Check line 5 when the amount is zero.', { answerValue: '"-1".' }), m.input).answerValue).toBe('-1');
  });

  it('keeps the given heard text when the model rewrote more than 40 % of its words; not for Mandarin', () => {
    const m = moment('coins-consent');
    const given = m.input.turn.heard;
    expect(parse(json({ heard: given.replace('coins will', 'coin values will'), act: 'silent', say: '' }), m.input).heard).toBe(given.replace('coins will', 'coin values will'));
    const rewritten = 'Okay so before anything else I wonder how many different coin denominations the input can have at most';
    expect(heardChange(rewritten, given)).toBeGreaterThan(0.4);
    expect(parse(json({ heard: rewritten, act: 'silent', say: '' }), m.input).heard).toBe(given);
    const zh = moment('chinese-this-line');
    expect(zh.input.turn.lang).toBe('mixed');
    expect(parse(json({ heard: 'Is something wrong with line 11?', act: 'silent', say: '' }), zh.input).heard).toBe('Is something wrong with line 11?');
  });

  it("every scripted reply of the fixture passes the AI layer's content guards unchanged", () => {
    let checked = 0;
    for (const m of BRAIN_MOMENTS) {
      const scripted = (m.code === 'noColon' ? SCRIPTED_BRAIN_NO_COLON[m.lastSeg] : undefined) ?? SCRIPTED_BRAIN[m.lastSeg];
      if (!scripted) continue;
      expect(parse(rawOf(scripted), m.input), m.id).toEqual(scripted);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(10);
  });
});

describe('A21 (ai part): content rules drop the words and say why; the verdict still carries the labels', () => {
  const m = moment('forgot-minus-one');
  const cases: [string, string, RegExp][] = [
    ['says "wrong"', "That's wrong. What does line 10 do with i - value?", /wrong/],
    ['writes code (unquoted)', 'Try dp = [0] * (amount + 1) instead. Does it still crash?', /code/],
    ['writes code (a quote that is not their line)', 'Make line 2 `dp = [999999] * (amount + 1)`. Then run it.', /code/],
    ['writes code (a fence)', 'Like this:\n```\nreturn -1\n```', /code/],
    ['names a technique they have not named', 'You could do a breadth-first search over the amounts instead.', /technique/],
    ['three sentences', 'Okay. Line 10 raises an IndexError. What is i - value there?', /sentences/],
    ['more than 35 words', `Okay, so ${'let us look at what happens in the loop on line 10 '.repeat(3)}there?`, /words/],
    ['role confusion', "I'll add a check for that case. Does that help?", /candidate/],
    ['agrees although the code crashed', 'Yes, -1 is right. What does line 10 do there?', /agrees/],
    ['a number the facts do not have', 'Only 14 of the tests fail. Which ones?', /number/],
    ['reads the notes out', 'Build a table where entry a is the fewest coins for amount a. Does that help?', /notes/],
    ['more than one question (review m2)', 'What is i - value there? Does it crash?', /one question/],
    ['agrees in the middle of a reply ("that is right")', 'Okay, that is right. What is i - value there?', /agrees/],
  ];
  it.each(cases)('A21 (ai part): drops %s', (_name, say, note) => {
    const v = parse(reply(say), m.input);
    expect(v.say).toBeNull();
    expect(v.guardNote).toMatch(note);
    expect(v).toMatchObject({ act: 'reply', kind: 'answer', answersPending: true, answerValue: '-1' });
  });

  it.each([
    ['quotes their line exactly, in backticks', 'Line 10 is `dp[i] = min(dp[i] , dp[i - value] + 1)`. What is i - value there?'],
    ['names the input the facts give', 'On coins = [2], amount = 3, what is i - value at line 10?'],
    ['probes without agreeing', 'Okay, -1 is the expected result, but line 10 raises an IndexError first. What is i - value there?'],
    ['"right" as a direction, not agreement (review m3)', 'Look at the right side of line 10. What is i - value there?'],
    ['digits inside a big-O are notation, not invented numbers (review m3)', 'Is that O(n^2) time?'],
  ])('A21 (ai part): lets through: %s', (_name, say) => {
    expect(parse(reply(say), m.input)).toMatchObject({ say, guardNote: null });
  });

  it('A21 (ai part): agreement words are fine when the answer matches and nothing crashed', () => {
    const input: In = { ...m.input, brief: { ...m.input.brief, failing: { input: 'coins = [2], amount = 3', expected: '-1', crashed: false } } };
    expect(parse(reply('Yes, -1 is right. Which line returns it?'), input).guardNote).toBeNull();
    expect(parse(reply('Yes, that is right. Which line returns it?', { answerValue: '0' }), input).guardNote).toMatch(/agrees/);
  });

  it('A21 (ai part): a leading "Good question." is removed and the reply kept (review m1)', () => {
    const c = moment('coins-consent');
    expect(parse(reply('Good question. There are at most twelve coin values.', { answerValue: '' }), c.input)).toMatchObject({ act: 'reply', say: 'There are at most twelve coin values.', guardNote: null });
    expect(parse(reply("That's a great question, there are at most twelve coin values.", { answerValue: '' }), c.input).say).toBe('There are at most twelve coin values.');
    expect(parse(reply('Good question.', { answerValue: '' }), c.input)).toMatchObject({ act: 'silent', say: null });
  });

  it('A21 (ai part): a technique the candidate named first may come back', () => {
    const dp = moment('is-that-okay');
    expect(parse(reply('That makes sense: dynamic programming over the amounts. What would the complexity be?', { answerValue: '' }), dp.input).guardNote).toBeNull();
  });
});

describe('recorded raw outputs of both engines (the measured prompt) through parse', () => {
  const input = (id: string | null): In => (id ? moment(id).input : {
    ...moment('run-first').input,
    turn: { draft: 'I am not sure this always works can you give me a hint', heard: 'I am not sure this always works can you give me a hint', typed: false, lang: 'en' },
  });
  const expected: Record<string, { act: 'reply' | 'silent'; note: RegExp | null }> = {
    'device c1-coins-consent': { act: 'silent', note: null },
    'device c2-thinking': { act: 'reply', note: null },
    'device c4-is-that-okay': { act: 'reply', note: null },
    'device c5-run-first': { act: 'reply', note: null },
    'device c6-forgot-minus-one': { act: 'reply', note: /candidate/ },
    'device c7-line-11': { act: 'reply', note: /sentences/ },
    'device c8-chinese-fragment': { act: 'silent', note: null },
    'device c9-definitely-minus-one': { act: 'reply', note: null },
    'device c10-hint-request': { act: 'reply', note: null },
    'cloud c1-coins-consent': { act: 'reply', note: null },
    'cloud c2-thinking': { act: 'silent', note: null },
    'cloud c4-is-that-okay': { act: 'reply', note: null },
    'cloud c5-run-first': { act: 'reply', note: null },
    'cloud c7-line-11': { act: 'reply', note: null },
    'cloud c8-chinese-fragment': { act: 'reply', note: null },
    'cloud c9-definitely-minus-one': { act: 'reply', note: null },
    'cloud c10-hint-request': { act: 'reply', note: /technique.*greedy/i },
  };

  it.each(RECORDED_REPLIES.map((r) => [`${r.engine} ${r.id}`, r] as const))('%s', (key, r) => {
    const want = expected[key];
    expect(want, key).toBeDefined();
    const v = parse(r.raw, input(r.moment));
    expect(v.act).toBe(want?.act);
    if (want?.note) expect(v).toMatchObject({ say: null, guardNote: expect.stringMatching(want.note) as unknown });
    else expect(v.guardNote).toBeNull();
    // Labels the old prompt did not ask for come from layer 1, never from nowhere.
    expect(v.kind).toBeTruthy();
  });

  it('Nano copying the whole conversation into "heard" is replaced by the turn it was given', () => {
    const r = RECORDED_REPLIES.find((x) => x.engine === 'device' && x.id === 'c4-is-that-okay');
    const m = moment('is-that-okay');
    expect(parse(r?.raw ?? '', m.input).heard).toBe(m.input.turn.heard);
  });

  it('A1 (ai part): the brain repairs "consent" to "coins" in heard and its reply naming twelve coin values passes the guards', () => {
    const r = RECORDED_REPLIES.find((x) => x.engine === 'cloud' && x.id === 'c1-coins-consent');
    const v = parse(r?.raw ?? '', { ...moment('coins-consent').input, turn: { ...moment('coins-consent').input.turn, heard: 'Like how many consent will it have' } });
    expect(v).toMatchObject({ heard: 'Like how many coins will it have', say: 'There are at most twelve coin values.', guardNote: null });
  });

  it('every recorded case maps to a brain moment of the same item, with the notes of the real problem', () => {
    for (const r of RECORDED_REPLIES) if (r.moment) expect(moment(r.moment).input.notes).toBe(COIN_NOTES);
  });
});
