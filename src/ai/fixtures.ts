// The hidden notes of the featured problem (longest substring without repeating characters), in
// the shapes the AI tasks take them. A copy on purpose: the evals and the tests of this layer are
// labelled against exactly these ids and keywords, and must not shift when the bank is edited.

import type { TaskIO } from '@/contracts';

export const STATEMENT = 'Given a string `s`, return the length of the longest contiguous substring in which no character appears more than once.';

export const EXAMPLES: string[] = ['"abcbde" → 4', '"zzzz" → 1'];

export const FACTS: TaskIO['answerClarification']['in']['facts'] = [
  { fact: 'The string can be empty. Return 0 for an empty string.', keywords: ['empty', 'no characters', 'length zero', 'blank'] },
  { fact: 'It is case-sensitive: uppercase and lowercase letters count as different characters.', keywords: ['case', 'uppercase', 'lowercase', 'capital'] },
  {
    fact: 'The string can contain any Unicode characters, including spaces, digits and symbols.',
    keywords: ['unicode', 'ascii', 'letters only', 'digits', 'spaces', 'symbols', 'special characters', 'alphabet'],
  },
  { fact: 'The string has at most 100,000 characters.', keywords: ['how long', 'how large', 'how big', 'length', 'size', 'maximum', 'limit'] },
  { fact: 'A substring is contiguous. It is not a subsequence.', keywords: ['contiguous', 'subsequence', 'consecutive', 'skip'] },
  {
    fact: 'Return only the length, not the substring itself.',
    keywords: ['return the substring', 'the string itself', 'just the length', 'only the length', 'what should i return'],
  },
];

export const EDGE_CASES: TaskIO['classifyUtterance']['in']['edgeCases'] = [
  { id: 'empty', label: 'empty string', keywords: ['empty', 'no characters', 'length zero'] },
  { id: 'all-same', label: 'every character the same', keywords: ['all the same', 'same character', 'every character is the same', 'all identical', 'zzzz', 'aaaa'] },
  {
    id: 'left-backwards',
    label: '"abba": the left edge must never move backwards',
    keywords: ['abba', 'backwards', 'move back', 'jump back', 'goes back', 'behind the left', 'before left', 'before the left', 'outside the window', 'outside of the window'],
  },
  { id: 'all-unique', label: 'no repeats at all', keywords: ['all unique', 'no repeats', 'all different', 'all distinct', 'whole string'] },
  { id: 'single', label: 'a single character', keywords: ['single character', 'one character', 'length one'] },
];

export const APPROACHES: TaskIO['classifyApproach']['in']['approaches'] = [
  {
    id: 'brute',
    name: 'brute force',
    summary: 'Try every starting index and extend to the right until a character repeats, keeping the best length.',
    tier: 'brute',
    keywords: ['brute force', 'every starting', 'every start', 'each starting', 'every substring', 'all substrings', 'two loops', 'nested loop', 'try every', 'simplest way'],
  },
  {
    id: 'window-set',
    name: 'sliding window with a set',
    summary: 'Keep a window with a set of its characters; on a repeat, remove characters from the left one at a time until the repeat is gone.',
    tier: 'optimal',
    keywords: ['sliding window', 'window', 'two pointers', 'shrink', 'remove from the left', 'set of characters', 'hash set'],
  },
  {
    id: 'window-last-seen',
    name: 'sliding window with last-seen indexes',
    summary: 'Keep the last index of each character in a hash map; on a repeat inside the window, move the left edge to one past that index.',
    tier: 'optimal',
    keywords: ['sliding window', 'last index', 'last seen', 'last position', 'hash map', 'dictionary', 'move the left', 'jump the left', 'left edge', 'left pointer'],
  },
];

/** What the session passes as `avoid`: the approach names and their keywords. */
export const AVOID: string[] = [...new Set(APPROACHES.flatMap((approach) => [approach.name, ...approach.keywords]))];

export const REVIEW_APPROACHES: TaskIO['reviewCode']['in']['approaches'] = [
  { id: 'brute', name: 'brute force', time: 'O(n^2)', space: 'O(k)', tier: 'brute' },
  { id: 'window-set', name: 'sliding window with a set', time: 'O(n)', space: 'O(k)', tier: 'optimal' },
  { id: 'window-last-seen', name: 'sliding window with last-seen indexes', time: 'O(n)', space: 'O(k)', tier: 'optimal' },
];

export const HINT_LEADING = "Think about it this way: when you see a character that's already in your window, what has to happen to the window?";

export const FOLLOW_UPS: TaskIO['pickFollowUp']['in']['followUps'] = [
  { index: 0, kind: 'variant', ask: "Let's extend it: what if each character may appear at most twice in the window?" },
  { index: 1, kind: 'scale', ask: 'What if the string came in as a stream, too large to keep in memory?' },
  { index: 2, kind: 'variant', ask: 'What would you change to return the substring itself instead of its length?' },
  { index: 3, kind: 'testing', ask: 'Which test cases would you write for this function?' },
  { index: 4, kind: 'constraint', ask: 'If the input were only lowercase English letters, could you use less memory?' },
];
