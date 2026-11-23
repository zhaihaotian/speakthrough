// The four editor states of the approved walkthrough (docs/walkthrough.html), copied verbatim,
// plus small broken programs. Test fixtures only: nothing in the app imports this file.

import type { Problem } from '@/contracts';

/** Correct but quadratic: passes every ordinary test and never finishes the large one in time. */
export const CODE_BRUTE = `def length_of_longest_substring(s: str) -> int:
    best = 0
    for i in range(len(s)):
        seen = set()
        for j in range(i, len(s)):
            if s[j] in seen:
                break
            seen.add(s[j])
            best = max(best, j - i + 1)
    return best`;

/** The window never shrinks: wrong as soon as a character repeats. */
export const CODE_PARTIAL = `def length_of_longest_substring(s: str) -> int:
    last_seen = {}
    best = 0
    left = 0
    for right, ch in enumerate(s):
        # TODO: when do I move left?
        last_seen[ch] = right
        best = max(best, right - left + 1)
    return best`;

/** The left edge can jump backwards: "abba" returns 3 instead of 2. Both visible examples still pass. */
export const CODE_BUGGY = `def length_of_longest_substring(s: str) -> int:
    last_seen = {}          # char -> last index
    best = 0
    left = 0
    for right, ch in enumerate(s):
        if ch in last_seen:
            left = last_seen[ch] + 1
        last_seen[ch] = right
        best = max(best, right - left + 1)
    return best`;

export const CODE_FULL = `def length_of_longest_substring(s: str) -> int:
    last_seen = {}          # char -> last index
    best = 0
    left = 0
    for right, ch in enumerate(s):
        if ch in last_seen and last_seen[ch] >= left:
            left = last_seen[ch] + 1
        last_seen[ch] = right
        best = max(best, right - left + 1)
    return best`;

/** Line 3 is missing its colon. */
export const CODE_SYNTAX_ERROR = `def length_of_longest_substring(s: str) -> int:
    best = 0
    for ch in s
        best += 1
    return best`;

export const CODE_WRONG_NAME = `def longest(s: str) -> int:
    return len(set(s))`;

/** Correct, except that it never returns for "abba". */
export const CODE_HANGS_ON_ABBA = `def length_of_longest_substring(s: str) -> int:
    while s == "abba":
        pass
    last_seen = {}
    best = 0
    left = 0
    for right, ch in enumerate(s):
        if ch in last_seen and last_seen[ch] >= left:
            left = last_seen[ch] + 1
        last_seen[ch] = right
        best = max(best, right - left + 1)
    return best`;

export const CODE_HANGS_ALWAYS = `def length_of_longest_substring(s: str) -> int:
    while True:
        pass`;

/** Prints while loading and on every call. */
export const CODE_PRINTS = `print("loading")

def length_of_longest_substring(s: str) -> int:
    print("called with", repr(s))
    return {"abcbde": 4, "zzzz": 1}.get(s, 0)`;

/**
 * A second, tiny problem whose argument is a list, for the "solution mutates its argument" case.
 * Only the fields the runner reads carry real content.
 */
export const DRAIN_PROBLEM: Problem = {
  id: 'sum-of-list',
  title: 'Sum of a list',
  difficulty: 'easy',
  topics: ['arrays'],
  source: 'generated',
  statement: 'Return the sum of `nums`.',
  spoken: 'return the sum of a list of integers.',
  examples: [
    { args: [[3, 1, 2]], expected: 6, input: 'nums = [3, 1, 2]', output: '6' },
    { args: [[]], expected: 0, input: 'nums = []', output: '0' },
  ],
  entry: 'def total(nums: list[int]) -> int',
  functionName: 'total',
  starterCode: 'def total(nums: list[int]) -> int:\n    pass\n',
  compare: 'exact',
  speechPhrases: [],
  hidden: {
    constraints: [],
    edgeCases: [],
    approaches: [],
    referenceSolution: 'def total(nums):\n    return sum(nums)\n',
    slowSolution: 'def total(nums):\n    return sum(nums)\n',
    hints: { leading: '', narrower: '', technique: '', keyStep: '' },
    tests: [
      { kind: 'example', args: [[3, 1, 2]], expected: 6 },
      { kind: 'edge', args: [[]], expected: 0 },
      { kind: 'random', argsPy: '[[rng.randint(-50, 50) for _ in range(20)]]' },
      { kind: 'large', argsPy: '[list(range(20000))]' },
    ],
    followUps: [],
    largeInputSpoken: '20,000 numbers',
  },
};

/** Empties the list it was given while adding it up. */
export const CODE_DRAINS_ARGUMENT = `def total(nums):
    result = 0
    while nums:
        result += nums.pop()
    return result`;
