// Problem bank contract. A problem is plain JSON: every value the Python runner needs is JSON-serialisable.
// Owned by the lead; workstreams import from here and never redefine these types.

export type Difficulty = 'easy' | 'medium' | 'hard';
export type TestKind = 'example' | 'edge' | 'random' | 'large';

/**
 * How the candidate's return value is compared with the expected value.
 * - exact: deep equality (ints vs floats: 2 == 2.0 is equal; tuples equal lists).
 * - unordered: both are lists; equal as multisets (order of the top-level list is free).
 * - unorderedNested: list of lists; inner lists and the outer list are both order-free.
 * - float: numbers (or lists of numbers) equal within 1e-6.
 */
export type CompareMode = 'exact' | 'unordered' | 'unorderedNested' | 'float';

export interface ProblemExample {
  /** Positional arguments for the entry function, as JSON values. */
  args: unknown[];
  expected: unknown;
  /** How the input is shown to the candidate, e.g. `"abcbdea"` or `nums = [2, 7, 11], target = 9`. */
  input: string;
  /** How the output is shown, e.g. `5`. */
  output: string;
  explain?: string;
}

export interface Approach {
  /** Stable id, kebab-case: 'brute', 'sliding-window'. */
  id: string;
  /** Short name the interviewer could say: 'sliding window'. */
  name: string;
  /** One sentence in plain words, for the interviewer model's notes. */
  summary: string;
  /** Canonical big-O (see shared/bigO.ts): 'O(n^2)', 'O(n log n)', 'O(n)', 'O(1)', 'O(n*m)'. */
  time: string;
  space: string;
  tier: 'brute' | 'better' | 'optimal';
  /** Lowercase phrases that name this approach ('two loops', 'every substring'). Kept in the bank; no code matches speech against them. */
  keywords: string[];
  /**
   * Only for non-optimal tiers: what the interviewer names when pushing for better, as a full
   * spoken sentence, e.g. "You look at the same characters again for every start. Can you avoid that?"
   */
  nudge?: string;
}

export interface EdgeCase {
  id: string;
  /** Short label for the checklist and report: 'empty string', '"abba": the window must not move backwards'. */
  label: string;
  /** Lowercase phrases that mean the candidate raised this case ('empty', 'no characters', 'abba', 'jump back'). */
  keywords: string[];
}

export interface Constraint {
  id: string;
  /** A fact the interviewer reveals only when asked: 'The string can be empty; return 0 for it.' */
  fact: string;
  keywords: string[];
}

/** Levels 2–5 of the hint ladder (SPEC 4.5). Level 1 is a generic "you're on the right track". */
export interface HintLadder {
  /** Level 2: a leading question that points at the key observation. */
  leading: string;
  /** Level 3: a narrower question or an either/or. */
  narrower: string;
  /** Level 4: names the technique: "Have you thought about a sliding window?" */
  technique: string;
  /** Level 5: states the key step outright. */
  keyStep: string;
}

export type FollowUpKind = 'optimize' | 'variant' | 'constraint' | 'scale' | 'testing' | 'edge' | 'complexity';

export interface FollowUp {
  kind: FollowUpKind;
  /** What the interviewer says, as one or two spoken sentences. */
  ask: string;
  /** What a good answer covers; used by the report and the on-device "was that a reasonable answer" check. */
  goodAnswer: string;
}

export interface HiddenTest {
  kind: TestKind;
  /** Positional args as JSON. Exactly one of args / argsPy is set. */
  args?: unknown[];
  /**
   * A Python expression that evaluates to the list of positional args. `rng` (a seeded
   * random.Random) and `string` are in scope. Use it for large or random inputs, e.g.
   * `["".join(rng.choice(string.ascii_lowercase) for _ in range(100000))]`.
   */
  argsPy?: string;
  /** Omit to take the reference solution's output (required omitted for argsPy tests). */
  expected?: unknown;
  /** Short display label; defaults to the repr of the args, truncated. e.g. `"abba"`. */
  label?: string;
  /** Edge case this test probes, if any. */
  edgeId?: string;
}

export interface ProblemNotes {
  constraints: Constraint[];
  edgeCases: EdgeCase[];
  /** Ordered from brute force to optimal. Exactly one or more entries have tier 'optimal'. */
  approaches: Approach[];
  /** Python source that defines the entry function. Every hidden test passes against it. */
  referenceSolution: string;
  /**
   * A correct but non-optimal solution (the brute-force approach). Bank check only: it must pass
   * every ordinary test and be at least 10x slower than the reference on the large test, which
   * proves the large test really separates the approaches.
   */
  slowSolution: string;
  hints: HintLadder;
  /** 10–15 tests: the examples, edge cases, a few random ones, and exactly one 'large'. */
  tests: HiddenTest[];
  followUps: FollowUp[];
  /** How the interviewer names the large input size aloud: '100,000 characters'. */
  largeInputSpoken: string;
}

export interface Problem {
  /** kebab-case, unique in the bank. */
  id: string;
  title: string;
  difficulty: Difficulty;
  topics: string[];
  source: 'bank' | 'pasted' | 'generated';
  /** Shown in the Problem card. Plain text; identifiers in `backticks`. Our own wording. */
  statement: string;
  /** What the interviewer says aloud to pose the problem: 1–2 sentences, starts lowercase after "Here's the problem:". */
  spoken: string;
  examples: ProblemExample[];
  /** Python signature without the colon: 'def length_of_longest_substring(s: str) -> int'. */
  entry: string;
  functionName: string;
  /** Initial editor content: the signature, a docstring-free body of `pass`. */
  starterCode: string;
  compare: CompareMode;
  /** Technical phrases for the speech engine's vocabulary: 'sliding window', 'hash map'. */
  speechPhrases: string[];
  hidden: ProblemNotes;
}

/** What may be rendered to the candidate. Never pass `hidden` into UI components. */
export type PublicProblem = Omit<Problem, 'hidden'>;

export function toPublic(p: Problem): PublicProblem {
  const { hidden: _hidden, ...rest } = p;
  return rest;
}
