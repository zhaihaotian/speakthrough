import type { Difficulty, Problem } from '@/contracts';

/**
 * The only fields of a problem the Setup screen may render. Built field by field (not by spreading)
 * so nothing from `problem.hidden` can ride along into a component.
 */
export interface ProblemRow {
  id: string;
  title: string;
  difficulty: Difficulty;
  topics: readonly string[];
  /** 'bank' = built in; anything else is the user's own (pasted or generated). */
  source: Problem['source'];
}

export function toRow(problem: Problem): ProblemRow {
  return {
    id: problem.id,
    title: problem.title,
    difficulty: problem.difficulty,
    // Own problems come back from this browser's storage, which is not type-checked: a topic that is
    // not a word would crash the topic menu and the search.
    topics: problem.topics.filter((topic) => typeof topic === 'string' && topic.trim() !== ''),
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
  /** '' = every topic. */
  topic: string;
}

export const NO_FILTER: ProblemFilter = { query: '', difficulty: 'all', topic: '' };

export function isFiltering(filter: ProblemFilter): boolean {
  return filter.query.trim() !== '' || filter.difficulty !== 'all' || filter.topic !== '';
}

/**
 * Every word of the query must appear in the title. Topics are searched only when `searchTopics`
 * is set (the list is showing them): otherwise typing a word that happens to be a technique would
 * reveal which problems use it. The topic menu still filters by topic: that is a deliberate choice.
 */
export function matchesFilter(row: ProblemRow, filter: ProblemFilter, searchTopics = false): boolean {
  if (filter.difficulty !== 'all' && row.difficulty !== filter.difficulty) return false;
  if (filter.topic !== '' && !row.topics.some((topic) => topic.toLowerCase() === filter.topic.toLowerCase())) return false;
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = (searchTopics ? `${row.title} ${row.topics.join(' ')}` : row.title).toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** Distinct topics, alphabetical, for the topic menu. */
export function topicsOf(rows: readonly ProblemRow[]): string[] {
  const seen = new Map<string, string>();
  for (const row of rows) {
    for (const topic of row.topics) {
      const key = topic.toLowerCase();
      if (!seen.has(key)) seen.set(key, topic);
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

export const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
