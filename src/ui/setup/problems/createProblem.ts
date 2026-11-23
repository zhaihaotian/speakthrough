// Turning pasted text or a topic into a problem the interviewer can run:
// cloud writes it → the reference solution is run against its own tests on this device →
// tests it fails are dropped → the problem is refused if too little survives → saved locally.

import type { AiClient, CodeRunner, Difficulty, LocalArchive, Problem, ProblemValidation } from '@/contracts';
import { errorText } from '@/ui/components/errorText';

/** Fewer hidden tests than this cannot tell a right solution from a wrong one. */
export const MIN_TESTS = 5;
export const PASTE_MIN_CHARS = 40;
export const PASTE_MAX_CHARS = 12000;
export const TOPIC_MAX_CHARS = 60;

export type CreateStage = 'writing' | 'checking' | 'saving';

export interface CreateRequest {
  pasted?: string;
  topic?: string;
  difficulty?: Difficulty;
}

export interface CreateDeps {
  ai: Pick<AiClient, 'run'>;
  runner: Pick<CodeRunner, 'validate'>;
  archive: Pick<LocalArchive, 'saveProblem'>;
  online(): boolean;
  /** Ids already used by the bank and by the user's saved problems. */
  takenIds(): ReadonlySet<string>;
}

export interface CreateOptions {
  signal?: AbortSignal;
  onStage?(stage: CreateStage): void;
}

export interface CreatedProblem {
  problem: Problem;
  /** Hidden tests that agree with the reference solution. */
  kept: number;
  dropped: number;
  /** Set when the problem works now but could not be stored on this device. */
  saveError: string | null;
}

export type CreateFailure = 'offline' | 'cloud' | 'malformed' | 'reference' | 'too_few_tests' | 'runner';

/** A refusal with a message written for the user: what happened and what to do. */
export class ProblemCreationError extends Error {
  constructor(public readonly reason: CreateFailure, message: string) {
    super(message);
    this.name = 'ProblemCreationError';
  }
}

function abortError(): Error {
  const err = new Error('Cancelled');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError();
}

const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** The AI layer already parses the shape; this guards the fields Setup, the runner and the room rely on. */
function isUsableProblem(value: unknown): value is Problem {
  if (!isRecord(value)) return false;
  const { hidden } = value;
  return nonEmpty(value.title) && nonEmpty(value.statement) && nonEmpty(value.entry)
    && nonEmpty(value.functionName) && typeof value.starterCode === 'string'
    && Array.isArray(value.examples) && value.examples.length > 0
    && isRecord(hidden) && Array.isArray(hidden.tests) && nonEmpty(hidden.referenceSolution);
}

function slug(text: string): string {
  const base = text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return base || 'problem';
}

/** Own problems are prefixed so they can never collide with a bank id, now or after a bank update. */
function uniqueId(title: string, taken: ReadonlySet<string>): string {
  const base = `own-${slug(title)}`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function jsonKey(value: unknown): string | null {
  try {
    return JSON.stringify(value) ?? null;
  } catch {
    return null;
  }
}

export async function createProblem(deps: CreateDeps, request: CreateRequest, options: CreateOptions = {}): Promise<CreatedProblem> {
  const { signal, onStage } = options;
  const pasted = request.pasted?.trim() ?? '';
  const topic = request.topic?.trim() ?? '';
  const fromPaste = pasted !== '';

  if (!deps.online()) {
    throw new ProblemCreationError(
      'offline',
      "You're offline, and writing a problem's notes and tests needs the cloud. Pick a problem from the bank for now and try this again when you're back online.",
    );
  }

  onStage?.('writing');
  let written: unknown;
  try {
    const input = fromPaste
      ? { pasted }
      : { ...(topic ? { topic } : {}), ...(request.difficulty ? { difficulty: request.difficulty } : {}) };
    const result = await deps.ai.run('generateProblem', input, signal ? { signal } : undefined);
    written = result.value;
  } catch (err) {
    throwIfAborted(signal);
    throw new ProblemCreationError(
      'cloud',
      `The cloud model could not write this problem (${errorText(err)}). Nothing was lost: try again in a moment, or pick a problem from the bank.`,
    );
  }
  throwIfAborted(signal);

  if (!isUsableProblem(written)) {
    throw new ProblemCreationError(
      'malformed',
      'The cloud model answered, but not with a complete problem. Try again: a second attempt usually works.',
    );
  }

  const problem: Problem = {
    ...written,
    id: uniqueId(written.title, deps.takenIds()),
    source: fromPaste ? 'pasted' : 'generated',
    difficulty: DIFFICULTIES.includes(written.difficulty) ? written.difficulty : request.difficulty ?? 'medium',
    topics: Array.isArray(written.topics) ? written.topics.filter(nonEmpty) : [],
  };

  onStage?.('checking');
  let validation: ProblemValidation;
  try {
    validation = await deps.runner.validate(problem);
  } catch (err) {
    throwIfAborted(signal);
    throw new ProblemCreationError(
      'runner',
      `The tests could not be checked because Python did not run on this device (${errorText(err)}). Wait until Python is ready under "Get ready", then try again.`,
    );
  }
  throwIfAborted(signal);

  // The runner's own message can quote the reference solution, which the candidate must not see.
  if (validation.error) {
    throw new ProblemCreationError(
      'reference',
      'The solution the cloud model wrote for this problem does not run, so its tests cannot be trusted. Try again: a second attempt usually works.',
    );
  }

  const allTests = problem.hidden.tests;
  const bad = new Set(validation.badTests);
  const tests = allTests.filter((_, index) => !bad.has(index));
  const dropped = allTests.length - tests.length;
  if (tests.length < MIN_TESTS) {
    throw new ProblemCreationError(
      'too_few_tests',
      `Only ${tests.length} of the ${allTests.length} tests the cloud model wrote agree with its own solution, and an interview needs at least ${MIN_TESTS}. Try again: a second attempt usually does better.`,
    );
  }

  // A visible example whose test was just dropped contradicts the solution the interviewer checks
  // against. Showing it would send the candidate after the wrong answer, so it goes too.
  const droppedArgs = new Set<string>();
  allTests.forEach((test, index) => {
    const key = bad.has(index) && test.args !== undefined ? jsonKey(test.args) : null;
    if (key !== null) droppedArgs.add(key);
  });
  const examples = problem.examples.filter((example) => {
    const key = jsonKey(example.args);
    return key === null || !droppedArgs.has(key);
  });
  if (examples.length === 0) {
    throw new ProblemCreationError(
      'reference',
      'The examples the cloud model wrote disagree with its own solution, so this problem cannot be trusted. Try again: a second attempt usually works.',
    );
  }

  const checked: Problem = { ...problem, examples, hidden: { ...problem.hidden, tests } };

  onStage?.('saving');
  let saveError: string | null = null;
  try {
    await deps.archive.saveProblem(checked);
  } catch (err) {
    // The problem is checked and usable for this visit; losing it later is worth a warning, not a refusal.
    saveError = errorText(err);
  }
  return { problem: checked, kept: tests.length, dropped, saveError };
}
