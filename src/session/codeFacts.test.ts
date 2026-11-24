import { describe, expect, it } from 'vitest';
import problemJson from '@/content/problems/coin-change.json';
import type { Problem } from '@/contracts';
import { toPublic } from '@/contracts';
import { buildCodeFacts, buildVocabulary, MAX_VOCABULARY, numberWord, parseLineRefs } from './codeFacts';
import {
  CODE_AT_464_NO_COLON, CODE_AT_464_PARSES, CODE_V1, EVIDENCE_SEGMENTS, SYNTAX_AT_464_NO_COLON, turnText,
} from './fixtures/evidenceCoinChange';

const coinChange = toPublic(problemJson as unknown as Problem);

describe('parseLineRefs', () => {
  it('A12a (runner part): the evidence wording "check the line 11th grammar" names line 11, on both texts', () => {
    expect(EVIDENCE_SEGMENTS[34]?.draft).toBe('Wait can I help me check the line 11th grammar');
    expect(parseLineRefs(turnText(34, 'draft'))).toEqual([11]);
    expect(parseLineRefs(turnText(34, 'heard'))).toEqual([11]);
  });

  it('A12a (runner part): the forms in the table', () => {
    expect(parseLineRefs('line 11')).toEqual([11]);
    expect(parseLineRefs('line 11th')).toEqual([11]);
    expect(parseLineRefs('the 11th line')).toEqual([11]);
    expect(parseLineRefs('line eleven')).toEqual([11]);
    expect(parseLineRefs('the eleventh line')).toEqual([11]);
    expect(parseLineRefs('lines 10 and 11')).toEqual([10, 11]);
    expect(parseLineRefs('line ten to twelve')).toEqual([10, 12]);
    expect(parseLineRefs('Line number 7, please.')).toEqual([7]);
    expect(parseLineRefs('line twenty-one and line thirty two')).toEqual([21, 32]);
    expect(parseLineRefs('line forty')).toEqual([40]);
    expect(parseLineRefs('the twenty-first line')).toEqual([21]);
    expect(parseLineRefs('lines 3, 4 and 5')).toEqual([3, 4, 5]);
  });

  it('A12a (runner part): at most 3, in order, no repeats', () => {
    expect(parseLineRefs('line 5, then line 2, line 5 again, line 9 and line 12')).toEqual([5, 2, 9]);
    expect(parseLineRefs('line 11 or line eleven')).toEqual([11]);
  });

  it('A12a (runner part): what is not a line reference', () => {
    expect(parseLineRefs('I only need one line of code')).toEqual([]);
    expect(parseLineRefs('three lines here')).toEqual([]);
    expect(parseLineRefs('the baseline is online')).toEqual([]);
    expect(parseLineRefs('this line is wrong')).toEqual([]);
    expect(parseLineRefs('first, let me think')).toEqual([]);
    expect(parseLineRefs('line 11 and one more thing')).toEqual([11]);
    expect(parseLineRefs('')).toEqual([]);
  });

  it('spells line numbers the way they are said', () => {
    expect([1, 11, 20, 23, 40, 41].map(numberWord)).toEqual(['one', 'eleven', 'twenty', 'twenty three', 'forty', '41']);
  });
});

describe('buildCodeFacts', () => {
  const text = turnText(34, 'draft');

  it('A12a (runner part): CODE_AT_464_PARSES: line 11 as it is in the editor now, syntax as given', () => {
    const syntax = { ok: true, line: null, message: null };
    expect(buildCodeFacts({ text, code: CODE_AT_464_PARSES, judgedCode: CODE_V1, syntax })).toEqual({
      lines: [{ line: 11, text: '    if dp[amount] == 999999 :' }],
      missingLines: [],
      syntax,
      codeLines: 13,
      changedSinceJudge: true,
    });
  });

  it('A12b (runner part): CODE_AT_464_NO_COLON: line 11 without its colon, the syntax check passed through', () => {
    const facts = buildCodeFacts({ text, code: CODE_AT_464_NO_COLON, judgedCode: null, syntax: SYNTAX_AT_464_NO_COLON });
    expect(facts.lines).toEqual([{ line: 11, text: '    if dp[amount] == 999999' }]);
    expect(facts.syntax).toEqual({ ok: false, line: 11, message: "expected ':'" });
    expect(facts.changedSinceJudge).toBe(true);
  });

  it('A12a (runner part): lines past the end are missing; unchanged code; no syntax result', () => {
    const facts = buildCodeFacts({ text: 'lines 2 and 40', code: CODE_V1, judgedCode: CODE_V1, syntax: null });
    expect(facts).toEqual({
      lines: [{ line: 2, text: '    dp = [999999] * amount' }],
      missingLines: [40],
      syntax: null,
      codeLines: 11,
      changedSinceJudge: false,
    });
    expect(buildCodeFacts({ text: 'line 1', code: '', judgedCode: null, syntax: null })).toMatchObject({ lines: [], missingLines: [1], codeLines: 0 });
    const long = `x = ${'1 + '.repeat(50)}1`;
    expect(buildCodeFacts({ text: 'line 1', code: long, judgedCode: null, syntax: null }).lines[0]?.text).toHaveLength(120);
  });
});

describe('buildVocabulary', () => {
  it('A12a (runner part): coin change with the evidence code: problem nouns first, at most 80, no repeats', () => {
    const words = buildVocabulary(coinChange, CODE_AT_464_PARSES);
    expect(words.length).toBeLessThanOrEqual(MAX_VOCABULARY);
    expect(words.slice(0, 2)).toEqual(['coins', 'amount']);
    for (const term of ['coin_change', 'coin change', 'dp', 'dp of i', 'dp zero', 'dp of amount', 'dp of i minus value',
      'minus one', 'index', 'array', 'IndexError', 'time complexity', 'O of n', 'line one', 'line eleven',
      'dynamic programming', 'base case']) {
      expect(words).toContain(term);
    }
    expect(new Set(words.map((word) => word.toLowerCase())).size).toBe(words.length);
    // Python's own words and type names are not listened for.
    for (const word of ['def', 'int', 'list', 'return', 'for']) expect(words).not.toContain(word);
  });

  it('keeps the problem phrases and the editor\'s line numbers when the code is huge', () => {
    const huge = Array.from({ length: 300 }, (_, i) => `variable_${i} = items_${i}[k_${i}]`).join('\n');
    const words = buildVocabulary(coinChange, huge);
    expect(words).toHaveLength(MAX_VOCABULARY);
    for (const phrase of coinChange.speechPhrases) expect(words).toContain(phrase);
    expect(words).toContain('line eleven');
  });

  it('puts the problem\'s own phrases before the generic spoken forms and the line numbers (brief order)', () => {
    const words = buildVocabulary(coinChange, CODE_AT_464_PARSES);
    const lastPhrase = Math.max(...coinChange.speechPhrases.map((phrase) => words.indexOf(phrase)));
    for (const generic of ['for loop', 'hash map', 'index', 'line one', 'line eleven']) {
      expect(words.indexOf(generic)).toBeGreaterThan(lastPhrase);
    }
  });

  it('leaves out single-letter parameters and Python literals quoted in the statement', () => {
    const problem = {
      ...coinChange,
      entry: 'def is_anagram(s: str, t: str) -> bool:',
      statement: 'Given two strings `s` and `t`, return `True` if `t` is an anagram of `s`, and `False` otherwise.',
    };
    const words = buildVocabulary(problem, '');
    for (const word of ['s', 't', 'True', 'False']) expect(words).not.toContain(word);
    expect(words).toContain('is_anagram');
    expect(words).toContain('anagram');
  });

  it('works on empty code and a problem without speech phrases', () => {
    const words = buildVocabulary({ ...coinChange, speechPhrases: [] }, '');
    expect(words[0]).toBe('coins');
    expect(words).toContain('line forty');
  });
});
