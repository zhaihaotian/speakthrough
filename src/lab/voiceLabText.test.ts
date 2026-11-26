import { describe, expect, it } from 'vitest';
import { diffWords, downloadPct, isMixedItem, LAB_ITEMS, latencyLabel, normaliseWords, pcmToFloat, score, summarise, whisperCallOptions } from './voiceLabText';

describe('normaliseWords', () => {
  it('lowercases and strips punctuation', () => {
    expect(normaliseWords('Wait, what is wrong? It says "enumerate".')).toEqual(['wait', 'what', 'is', 'wrong', 'it', 'says', 'enumerate']);
  });
  it('treats spoken and written big-O alike', () => {
    expect(normaliseWords('O(n^2)')).toEqual(['o', 'of', 'n', 'squared']);
    expect(normaliseWords('O(n²)')).toEqual(['o', 'of', 'n', 'squared']);
    expect(normaliseWords('Big O of n squared')).toEqual(['o', 'of', 'n', 'squared']);
  });
  it('reads dp[i] as dp of i and digits as words', () => {
    expect(normaliseWords('dp[i] and dp[0] = 0, line 3')).toEqual(['dp', 'of', 'i', 'and', 'dp', 'of', 'zero', 'zero', 'line', 'three']);
  });
  it('splits Han characters and matches -ise/-ize', () => {
    expect(normaliseWords('我想先枚举 every pair, then optimise it.')).toEqual(['我', '想', '先', '枚', '举', 'every', 'pair', 'then', 'optimize', 'it']);
    expect(normaliseWords('optimize')).toEqual(normaliseWords('optimise'));
  });
  it('keeps inner apostrophes and drops quote marks', () => {
    expect(normaliseWords("'Let's' go")).toEqual(["let's", 'go']);
  });
});

describe('diffWords', () => {
  it('finds substitutions, insertions and deletions', () => {
    const ops = diffWords(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd', 'e']);
    expect(ops).toEqual([
      { kind: 'same', word: 'a' },
      { kind: 'sub', ref: 'b', hyp: 'x' },
      { kind: 'same', word: 'c' },
      { kind: 'same', word: 'd' },
      { kind: 'ins', hyp: 'e' },
    ]);
    expect(diffWords(['a', 'b'], ['b'])).toEqual([{ kind: 'del', ref: 'a' }, { kind: 'same', word: 'b' }]);
    expect(diffWords([], [])).toEqual([]);
  });
});

describe('score', () => {
  it('is 0 for a match after normalisation', () => {
    expect(score('The time complexity is O of n squared.', 'the time complexity is O(n^2)').wer).toBe(0);
  });
  it('counts errors over reference words', () => {
    const s = score('I will enumerate every pair', 'I will a new merit every pair');
    // enumerate -> a, + new, + merit: 3 errors over 5 words.
    expect(s.errors).toBe(3);
    expect(s.wer).toBe(0.6);
  });
  it('is 1 for an empty hypothesis', () => {
    expect(score('can a list be empty', '').wer).toBe(1);
  });
});

describe('summarise', () => {
  it('averages WER over scored items and latency over answers; errors are counted apart', () => {
    const rows = [
      { hasRef: true, out: { a: { text: 'x', wer: 0.2, ms: 100 }, b: { error: 'boom' } } },
      { hasRef: true, out: { a: { text: 'y', wer: 0.4, ms: 300 }, b: { text: 'z', wer: 0, ms: 50 } } },
      { hasRef: false, out: { a: { text: 'free', ms: 200 } } },
    ];
    expect(summarise(['a', 'b', 'c'], rows)).toEqual([
      { engine: 'a', avgWer: 0.3, scored: 2, avgMs: 200, answered: 3, errors: 0, firstMs: null, laterMs: 200 },
      { engine: 'b', avgWer: 0, scored: 1, avgMs: 50, answered: 1, errors: 1, firstMs: null, laterMs: 50 },
      { engine: 'c', avgWer: null, scored: 0, avgMs: null, answered: 0, errors: 0, firstMs: null, laterMs: null },
    ]);
  });
});

describe('local model helpers', () => {
  it('splits first-run latency from later runs', () => {
    const rows = [
      { hasRef: true, out: { w: { text: 'a', wer: 0, ms: 5000, first: true } } },
      { hasRef: true, out: { w: { text: 'b', wer: 0, ms: 300 } } },
      { hasRef: true, out: { w: { text: 'c', wer: 0, ms: 500 } } },
    ];
    const [row] = summarise(['w'], rows);
    expect(row).toMatchObject({ firstMs: 5000, laterMs: 400, avgMs: 1933 });
    expect(latencyLabel(row!, true)).toBe('首次 5000 ms / 之后 400 ms');
    expect(latencyLabel(row!, false)).toBe('1933 ms');
    expect(latencyLabel({ avgMs: null, firstMs: null, laterMs: null }, true)).toBe('—');
  });
  it('marks only the Chinese-English items as mixed', () => {
    expect(LAB_ITEMS.filter(isMixedItem).map((i) => i.id)).toEqual(['mix1', 'mix2']);
  });
  it('converts PCM and builds Whisper options', () => {
    expect([...pcmToFloat(Int16Array.from([0, -32768, 16384]))]).toEqual([0, -1, 0.5]);
    expect(whisperCallOptions(false, 5000)).toEqual({ task: 'transcribe', language: 'english' });
    expect(whisperCallOptions(true, 5000)).toEqual({ task: 'transcribe' });
    expect(whisperCallOptions(false, 30_200)).toEqual({ task: 'transcribe', language: 'english', chunk_length_s: 30, stride_length_s: 5 });
  });
  it('caps the download percentage below 100', () => {
    expect(downloadPct(0, 100)).toBe(0);
    expect(downloadPct(50 * 1024 * 1024, 100)).toBe(50);
    expect(downloadPct(500 * 1024 * 1024, 100)).toBe(99);
    expect(downloadPct(10, 0)).toBeNull();
  });
});
