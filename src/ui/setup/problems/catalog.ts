import type { Difficulty, Problem } from '@/contracts';

/**
 * The only fields of a problem the Setup screen may render. Built field by field (not by spreading)
 * so nothing from `problem.hidden` can ride along into a component.
 */
export interface ProblemRow {
  id: string;
  title: string;
  difficulty: Difficulty;
  /** 'bank' = built in; anything else is the user's own (pasted or generated). */
  source: Problem['source'];
}

export function toRow(problem: Problem): ProblemRow {
  return {
    id: problem.id,
    title: problem.title,
    difficulty: problem.difficulty,
    source: problem.source,
  };
}

export interface Catalog {
  /** The user's own problems, newest first. */
  own: ProblemRow[];
  bank: ProblemRow[];
  /** Full problems by id, for handing the chosen one to the interview. Never rendered. */
  byId: ReadonlyMap<string, Problem>;
}

export function buildCatalog(bank: readonly Problem[], own: readonly Problem[]): Catalog {
  const byId = new Map<string, Problem>();
  for (const problem of bank) byId.set(problem.id, problem);
  const ownRows: ProblemRow[] = [];
  for (const problem of own) {
    // A bank problem keeps its id; new own problems get an id no bank problem uses (see createProblem).
    if (byId.has(problem.id)) continue;
    byId.set(problem.id, problem);
    ownRows.push(toRow(problem));
  }
  return { own: ownRows, bank: bank.map(toRow), byId };
}

export interface ProblemFilter {
  query: string;
  difficulty: Difficulty | 'all';
}

export const NO_FILTER: ProblemFilter = { query: '', difficulty: 'all' };

export function isFiltering(filter: ProblemFilter): boolean {
  return filter.query.trim() !== '' || filter.difficulty !== 'all';
}

/**
 * Every word of the query must appear in the title. Topics are never shown or searched: they name
 * the technique, and finding it is the first thing the interview asks of the candidate.
 */
export function matchesFilter(row: ProblemRow, filter: ProblemFilter): boolean {
  if (filter.difficulty !== 'all' && row.difficulty !== filter.difficulty) return false;
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const title = row.title.toLowerCase();
  return words.every((word) => title.includes(word));
}

export const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
