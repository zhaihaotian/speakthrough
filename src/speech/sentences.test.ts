import { describe, expect, it } from 'vitest';
import { splitSentences } from './sentences';

describe('splitSentences', () => {
  it('splits on sentence ends and keeps the punctuation', () => {
    expect(splitSentences('It works. Can you do better? Think about space!')).toEqual([
      'It works.', 'Can you do better?', 'Think about space!',
    ]);
  });

  it('returns one sentence unchanged and nothing for empty text', () => {
    expect(splitSentences('Go ahead')).toEqual(['Go ahead']);
    expect(splitSentences('   ')).toEqual([]);
    expect(splitSentences('')).toEqual([]);
  });

  it('does not split inside numbers, identifiers or code', () => {
    expect(splitSentences('What does your code return for s = "ab.ba"? Try nums.length first.')).toEqual([
      'What does your code return for s = "ab.ba"?', 'Try nums.length first.',
    ]);
    expect(splitSentences('That takes 1.5 seconds. Too slow.')).toEqual(['That takes 1.5 seconds.', 'Too slow.']);
  });

  it('does not split after common abbreviations or before lower case', () => {
    expect(splitSentences('Use a structure, e.g. a hash map. Then scan once.')).toEqual([
      'Use a structure, e.g. a hash map.', 'Then scan once.',
    ]);
    expect(splitSentences('Brute force vs. the sliding window. Which one?')).toEqual([
      'Brute force vs. the sliding window.', 'Which one?',
    ]);
    expect(splitSentences('Hmm... what about duplicates? Good.')).toEqual(['Hmm... what about duplicates?', 'Good.']);
  });

  it('keeps closing quotes and brackets with their sentence', () => {
    expect(splitSentences('You said "it is linear." Is it? (Think again.) Okay.')).toEqual([
      'You said "it is linear."', 'Is it?', '(Think again.)', 'Okay.',
    ]);
  });

  it('treats line breaks as sentence ends and collapses whitespace', () => {
    expect(splitSentences('First   line\n\nSecond line.  Third')).toEqual(['First line', 'Second line.', 'Third']);
  });

  it('breaks a sentence that is too long for one utterance, at clause boundaries when it can', () => {
    const long = `${'word '.repeat(30).trim()}, ${'more '.repeat(30).trim()}, and ${'tail '.repeat(20).trim()}.`;
    const parts = splitSentences(long, 200);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(200);
    expect(parts[0]?.endsWith(',')).toBe(true);
    expect(parts.join(' ')).toBe(long);
  });

  it('breaks at spaces when there is no clause boundary, and hard-cuts a single endless word', () => {
    const words = 'alpha '.repeat(100).trim();
    const parts = splitSentences(words, 50);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(50);
    expect(parts.join(' ')).toBe(words);

    const blob = 'x'.repeat(120);
    expect(splitSentences(blob, 50).map((p) => p.length)).toEqual([50, 50, 20]);
  });
});
