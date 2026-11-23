// The built-in problem bank. Each problem is one JSON file in ./problems, checked by
// `npm run verify:problems` (reference solution vs. every hidden test).

import type { Problem } from '@/contracts';

const modules = import.meta.glob<Problem>('./problems/*.json', { eager: true, import: 'default' });

const ORDER: Record<Problem['difficulty'], number> = { easy: 0, medium: 1, hard: 2 };

export const PROBLEMS: readonly Problem[] = Object.values(modules)
  .slice()
  .sort((a, b) => ORDER[a.difficulty] - ORDER[b.difficulty] || a.title.localeCompare(b.title));

export function getProblem(id: string): Problem | undefined {
  return PROBLEMS.find((p) => p.id === id);
}

/** The problem used in the walkthrough and the demo video. */
export const FEATURED_PROBLEM_ID = 'longest-substring-without-repeating';
