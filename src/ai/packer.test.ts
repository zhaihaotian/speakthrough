import { describe, expect, it } from 'vitest';
import type { TaskIO, Turn } from '@/contracts';
import { CLOUD_TOKEN_CAP, HARD_TOKEN_CAP, SOFT_TOKEN_BUDGET, clipEnd, clipMiddle, estimateTokens, fitPrompt, packCode, packTurns, sections } from './packer';
import { TASKS } from './tasks';
import { CLOUD_INPUTS, DEVICE_INPUTS, DEVICE_TASK_NAMES } from './testing';

const turns = (n: number, length = 60): Turn[] =>
  Array.from({ length: n }, (_, i): Turn => ({ who: i % 2 ? 'you' : 'interviewer', text: `turn ${i} ${'word '.repeat(Math.ceil(length / 5))}`.trim() }));

describe('helpers', () => {
  it('estimates tokens as characters / 4', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });

  it('clipMiddle keeps both ends within the limit', () => {
    const long = `START ${'x'.repeat(500)} END`;
    const clipped = clipMiddle(long, 100);
    expect(clipped.length).toBeLessThanOrEqual(100);
    expect(clipped.startsWith('START')).toBe(true);
    expect(clipped.endsWith('END')).toBe(true);
    expect(clipMiddle('short', 100)).toBe('short');
  });

  it('clipEnd cuts the tail', () => {
    expect(clipEnd('abcdefghij', 5)).toBe('abcd…');
    expect(clipEnd('abc', 5)).toBe('abc');
  });

  it('sections skips empty parts', () => {
    expect(sections('a', '', null, false, undefined, '  ', 'b')).toBe('a\n\nb');
  });
});

describe('packTurns', () => {
  it('labels speakers and keeps the newest turns, oldest first', () => {
    const packed = packTurns(turns(10), { maxTurns: 3, maxTokens: 500 });
    expect(packed.split('\n')).toHaveLength(3);
    expect(packed).toMatch(/^Candidate: turn 7 /);
    expect(packed).toMatch(/\nCandidate: turn 9 /);
    expect(packed).toContain('Interviewer: turn 8');
  });

  it('drops older turns before it exceeds the token budget', () => {
    const packed = packTurns(turns(20, 300), { maxTurns: 10, maxTokens: 200 });
    expect(estimateTokens(packed)).toBeLessThanOrEqual(200);
    expect(packed).toContain('turn 19');
    expect(packed).not.toContain('turn 10 ');
  });

  it('shortens a single huge turn instead of dropping all context', () => {
    const packed = packTurns([{ who: 'you', text: 'x'.repeat(10_000) }], { maxTokens: 100, perTurnChars: 10_000 });
    expect(packed.startsWith('Candidate: ')).toBe(true);
    expect(estimateTokens(packed)).toBeLessThanOrEqual(100);
  });

  it('returns an empty string when there is nothing to show', () => {
    expect(packTurns([])).toBe('');
    expect(packTurns([{ who: 'you', text: '   ' }])).toBe('');
  });
});

describe('packCode', () => {
  it('leaves short code alone', () => {
    expect(packCode('def f(s):\n    return 0\n', 100)).toBe('def f(s):\n    return 0');
  });

  it('keeps the signature and the latest lines of long code, and says what it dropped', () => {
    const code = ['def solve(nums: list[int]) -> int:', ...Array.from({ length: 400 }, (_, i) => `    step_${i} = nums[${i}] + ${i}`), '    return best'].join('\n');
    const packed = packCode(code, 300);
    expect(estimateTokens(packed)).toBeLessThanOrEqual(300);
    expect(packed.startsWith('def solve(nums: list[int]) -> int:')).toBe(true);
    expect(packed.endsWith('    return best')).toBe(true);
    expect(packed).toMatch(/# … \d+ lines omitted …/);
  });

  it('survives one enormous line', () => {
    expect(estimateTokens(packCode(`x = "${'a'.repeat(50_000)}"`, 200))).toBeLessThanOrEqual(200);
  });
});

describe('prompt budgets, every Gemini Nano task', () => {
  const total = (name: (typeof DEVICE_TASK_NAMES)[number], input: unknown): number => {
    const spec = TASKS[name] as unknown as { system: string; buildPrompt(input: unknown): string };
    return estimateTokens(spec.system) + estimateTokens(fitPrompt(spec.system, spec.buildPrompt(input)));
  };

  it.each(DEVICE_TASK_NAMES)('%s: a typical call stays near 1–2k tokens', (name) => {
    expect(total(name, DEVICE_INPUTS[name])).toBeLessThanOrEqual(SOFT_TOKEN_BUDGET);
  });

  const HUGE = 'so I think the window should keep growing '.repeat(2_000);
  const recent = turns(300, 2_000);
  const worst: { [K in (typeof DEVICE_TASK_NAMES)[number]]: TaskIO[K]['in'] } = {
    polishEnglish: { utterance: HUGE },
    refineTurn: { text: HUGE, vocabulary: Array.from({ length: 500 }, () => HUGE), problemTitle: HUGE, statement: HUGE },
  };

  it.each(DEVICE_TASK_NAMES)('%s: the worst input stays under the hard cap', (name) => {
    const spec = TASKS[name] as unknown as { system: string; buildPrompt(input: unknown): string };
    const raw = estimateTokens(spec.system) + estimateTokens(spec.buildPrompt(worst[name]));
    // The task's own trimming does the work; fitPrompt is only the last line of defence.
    expect(raw, 'before fitPrompt').toBeLessThanOrEqual(HARD_TOKEN_CAP);
    expect(total(name, worst[name])).toBeLessThanOrEqual(HARD_TOKEN_CAP);
  });

  it('howToSay: a typical call is small, and the worst input stays under the cloud cap', () => {
    const worstHow: TaskIO['howToSay']['in'] = { zh: '\u679a'.repeat(20_000), recent, problemTitle: HUGE, vocabulary: Array.from({ length: 500 }, () => HUGE) };
    const spec = TASKS.howToSay;
    expect(estimateTokens(spec.system) + estimateTokens(spec.buildPrompt(worstHow))).toBeLessThanOrEqual(CLOUD_TOKEN_CAP);
    expect(estimateTokens(spec.system) + estimateTokens(spec.buildPrompt(CLOUD_INPUTS.howToSay))).toBeLessThanOrEqual(SOFT_TOKEN_BUDGET);
  });

  it('coachTurns: a whole interview (60 turns, clipped) fits the cloud cap in one call', () => {
    const turnsIn = Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, text: HUGE, before: HUGE }));
    expect(estimateTokens(TASKS.coachTurns.system) + estimateTokens(TASKS.coachTurns.buildPrompt({ problemTitle: 'Two Sum', turns: turnsIn }))).toBeLessThanOrEqual(CLOUD_TOKEN_CAP);
  });

  it('a long prompt still ends with the utterance being asked about', () => {
    const prompt = TASKS.polishEnglish.buildPrompt({ utterance: `${HUGE} is the input sorted` });
    expect(prompt.endsWith('is the input sorted" ->')).toBe(true);
  });

  it('fitPrompt cuts the middle and keeps the question at the end', () => {
    const fitted = fitPrompt('s'.repeat(4_000), `HEADER ${'x'.repeat(100_000)} the question ->`);
    expect(estimateTokens(fitted) + 1_000).toBeLessThanOrEqual(HARD_TOKEN_CAP);
    expect(fitted.startsWith('HEADER')).toBe(true);
    expect(fitted.endsWith('the question ->')).toBe(true);
    expect(fitPrompt('system', 'short prompt')).toBe('short prompt');
  });
});
