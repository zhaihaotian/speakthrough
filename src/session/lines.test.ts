import { describe, expect, it } from 'vitest';
import * as lines from './lines';

describe('the fixed lines', () => {
  it('opens with the length, the problem and the invitation', () => {
    const spoken = 'given a string, find the length of the longest substring with no repeating characters.';
    expect(lines.openingLine(spoken, 45 * 60)).toBe(
      "Hi, thanks for joining. We have 45 minutes. Here's the problem: given a string, find the length of the longest "
      + 'substring with no repeating characters. Feel free to ask questions, and think out loud as you go.',
    );
    expect(lines.openingLine(spoken, 40 * 60)).toContain('We have 40 minutes.');
    expect(lines.openingLine(spoken, null)).toBe(
      "Hi, thanks for joining. Here's the problem: given a string, find the length of the longest substring with no "
      + 'repeating characters. Feel free to ask questions, and think out loud as you go.',
    );
  });

  it('ends the problem with exactly one full stop, whatever the bank wrote', () => {
    expect(lines.openingLine('reverse a linked list', null)).toContain("Here's the problem: reverse a linked list. Feel free");
    expect(lines.openingLine('  is it a palindrome?  ', null)).toContain("Here's the problem: is it a palindrome? Feel free");
    expect(lines.openingLine('  ', 2700)).toBe(
      'Hi, thanks for joining. We have 45 minutes. The problem is on your screen. Feel free to ask questions, and think out loud as you go.',
    );
  });

  it.each([
    [lines.hintOnTrackLine(), "You're on the right track."],
    [lines.timeWarningLine(600), 'We have about 10 minutes left.'],
    [lines.doneNote(), "I'm done · hidden tests ran silently in your browser"],
  ])('%s', (actual, expected) => {
    expect(actual).toBe(expected);
  });

  it('no line says "wrong" or names a site or a company', () => {
    const every = [lines.openingLine('find the thing.', 2700), lines.hintOnTrackLine(), lines.doneNote(), lines.timeWarningLine(600)];
    for (const line of every) expect(line).not.toMatch(/wrong|incorrect|mistake|leetcode|hackerrank|google|meta|amazon/i);
  });
});
