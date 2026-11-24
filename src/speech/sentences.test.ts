import { describe, expect, it } from 'vitest';
import { splitSentences } from './sentences';
import { restAfter } from './sentences';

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

describe('restAfter: what is left of a line the cloud voice stopped in the middle of', () => {
  const line = 'Hi, thanks for joining. Here is the problem: find the fewest coins. Feel free to ask questions.';

  it('starts again at the sentence that was being said', () => {
    expect(restAfter(line, 0.3)).toBe(line);
    expect(restAfter(line, 3)).toBe('Here is the problem: find the fewest coins. Feel free to ask questions.');
    expect(restAfter(line, 6)).toBe('Feel free to ask questions.');
  });

  it('says nothing more when the line was all but finished', () => {
    expect(restAfter(line, 8)).toBe('');
    expect(restAfter(line, 60)).toBe('');
  });

  it('never skips ahead on a nonsense duration', () => {
    expect(restAfter(line, -1)).toBe(line);
    expect(restAfter('', 3)).toBe('');
  });
});
