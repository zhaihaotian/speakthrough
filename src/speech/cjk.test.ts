import { describe, expect, it } from 'vitest';
import { countScripts, hanShare, looksChinese } from './cjk';

describe('script counting', () => {
  it('counts Han characters, kana, hangul and words of other scripts', () => {
    expect(countScripts('左边界只能往右移')).toEqual({ han: 8, kana: 0, hangul: 0, otherWords: 0 });
    expect(countScripts("it's a two-pointer approach")).toEqual({ han: 0, kana: 0, hangul: 0, otherWords: 4 });
    expect(countScripts('用hash map存下标')).toEqual({ han: 4, kana: 0, hangul: 0, otherWords: 2 });
    expect(countScripts('これは漢字です')).toMatchObject({ han: 2, kana: 5 });
    expect(countScripts('한국어')).toMatchObject({ han: 0, hangul: 3 });
    expect(countScripts('  ，。！ 123 ')).toEqual({ han: 0, kana: 0, hangul: 0, otherWords: 1 });
  });

  it('measures the Chinese share with a word of English counting as one unit', () => {
    expect(hanShare('左边界只能往右移，不能往回跳')).toBe(1);
    expect(hanShare('The left edge only moves forward.')).toBe(0);
    expect(hanShare('')).toBe(0);
    expect(hanShare('我想用 hash map 来存每个 character 的 last index')).toBeCloseTo(8 / 13);
  });
});

describe('looksChinese', () => {
  it.each([
    '左边界只能往右移，不能往回跳',
    '我想用 hash map 来存每个 character 的 last index',
    '时间复杂度是 O(n)',
    '滑动窗口',
  ])('true for %s', (text) => {
    expect(looksChinese(text)).toBe(true);
  });

  it.each([
    'The left edge only moves forward.',
    'how do you say this in English',
    'how do you say 左边界 in English',
    '',
    '   ',
    'O(n log n)',
    'これは日本語の文章です',
    '한국어 문장입니다',
    'In this very long English sentence about arrays there is exactly one 字 and nothing more than that',
  ])('false for %s', (text) => {
    expect(looksChinese(text)).toBe(false);
  });
});
