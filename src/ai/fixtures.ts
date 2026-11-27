// The featured problem (longest substring without repeating characters), in the shapes the AI
// tasks take it. A copy on purpose: the tests of this layer must not shift when the bank is edited.

import type { TaskIO } from '@/contracts';

export const STATEMENT = 'Given a string `s`, return the length of the longest contiguous substring in which no character appears more than once.';

export const REVIEW_APPROACHES: TaskIO['reviewCode']['in']['approaches'] = [
  { id: 'brute', name: 'brute force', time: 'O(n^2)', space: 'O(k)', tier: 'brute' },
  { id: 'window-set', name: 'sliding window with a set', time: 'O(n)', space: 'O(k)', tier: 'optimal' },
  { id: 'window-last-seen', name: 'sliding window with last-seen indexes', time: 'O(n)', space: 'O(k)', tier: 'optimal' },
];
