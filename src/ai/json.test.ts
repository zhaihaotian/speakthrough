import { describe, expect, it } from 'vitest';
import { BadOutputError, enumValue, extractJson, extractObject, finiteNumber, looseText, text, textList } from './json';

describe('extractJson', () => {
  it.each([
    ['bare', '{"category":"thinking","also":[]}'],
    ['whitespace and BOM', '﻿  {"category":"thinking","also":[]}\n'],
    ['json fence', '```json\n{"category":"thinking","also":[]}\n```'],
    ['plain fence', '```\n{"category":"thinking","also":[]}\n```'],
    ['leading text', 'Sure! Here is the JSON:\n{"category":"thinking","also":[]}'],
    ['trailing text', '{"category":"thinking","also":[]}\nLet me know if you need anything else.'],
    ['text on both sides with a fence', 'Here you go:\n```json\n{"category":"thinking","also":[]}\n```\nDone.'],
    ['a brace in the prose before it', 'The set {a, b} matters. {"category":"thinking","also":[]}'],
  ])('%s', (_label, raw) => {
    expect(extractJson(raw)).toEqual({ category: 'thinking', also: [] });
  });

  it('keeps braces and quotes inside strings', () => {
    expect(extractJson('Answer: {"text":"use {braces} and \\"quotes\\" }","n":1} trailing }')).toEqual({ text: 'use {braces} and "quotes" }', n: 1 });
  });

  it('reads an array', () => {
    expect(extractJson('result: [1, {"a": 2}]')).toEqual([1, { a: 2 }]);
  });

  it.each(['', '   ', 'no json here', '{"category": "thinking"', '{category: thinking}', '42', '"just a string"'])('throws on %j', (raw) => {
    expect(() => extractJson(raw)).toThrow(BadOutputError);
  });

  it('extractObject refuses an array', () => {
    expect(() => extractObject('[1,2]')).toThrow(BadOutputError);
  });
});

describe('field readers', () => {
  it('enumValue accepts case differences and rejects anything else', () => {
    expect(enumValue('Thinking ', ['thinking', 'done'] as const, 'category')).toBe('thinking');
    expect(() => enumValue('pondering', ['thinking', 'done'] as const, 'category')).toThrow(/pondering/);
    expect(() => enumValue(undefined, ['thinking'] as const, 'category')).toThrow(BadOutputError);
    expect(() => enumValue(3, ['thinking'] as const, 'category')).toThrow(BadOutputError);
  });

  it('text, looseText, textList, finiteNumber', () => {
    expect(text('  hi ', 'x')).toBe('hi');
    expect(() => text('  ', 'x')).toThrow(BadOutputError);
    expect(() => text(null, 'x')).toThrow(BadOutputError);
    expect(looseText(7)).toBe('');
    expect(textList([' a ', '', 3, 'b'])).toEqual(['a', 'b']);
    expect(textList('a')).toEqual([]);
    expect(finiteNumber('3', 'n')).toBe(3);
    expect(() => finiteNumber('three', 'n')).toThrow(BadOutputError);
    expect(() => finiteNumber(Number.NaN, 'n')).toThrow(BadOutputError);
  });
});
