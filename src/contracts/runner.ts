// Code runner contract: Python in the browser (Pyodide in a worker). Not AI. Code never leaves the device.

import type { Problem, TestKind } from './problem';

export type RunnerStatus = 'idle' | 'loading' | 'ready' | 'running' | 'error';

/** One visible case from Run: an example of the problem or an input the candidate added. */
export interface RunCaseResult {
  /** How the input is shown: `"abcbdea"`. */
  input: string;
  /** repr() of the returned value; null when it raised or timed out. */
  output: string | null;
  /** repr() of the expected value; null for custom inputs. */
  expected: string | null;
  /** true/false for examples; null for custom inputs (nothing to compare with). */
  ok: boolean | null;
  /** What the code printed during this case (truncated). */
  stdout: string;
  /** Last lines of the traceback, with the candidate's line numbers; null when it ran. */
  error: string | null;
  ms: number;
  custom: boolean;
}

export interface RunResult {
  cases: RunCaseResult[];
  totalMs: number;
  /** Set when the code did not even compile/define the entry function: message with line number. */
  fatal: string | null;
  timedOut: boolean;
}

export interface JudgeTestResult {
  index: number;
  kind: TestKind;
  /** Short display label of the input. */
  label: string;
  expected: string;
  got: string | null;
  ok: boolean;
  error: string | null;
  ms: number;
  /** Large test only: the reference solution's time on the same input. */
  refMs: number | null;
  tooSlow: boolean;
  edgeId: string | null;
}

export interface JudgeResult {
  passed: number;
  total: number;
  /** Every test returned the right value (a too-slow large test still counts as passed if correct). */
  allPassed: boolean;
  /** Correct but the large input took more than SLOW_FACTOR times the reference (or hit the timeout). */
  tooSlow: boolean;
  fatal: string | null;
  tests: JudgeTestResult[];
  /** The failing test with the shortest label, if any. */
  shortestFail: JudgeTestResult | null;
  totalMs: number;
}

/**
 * v0.3: result of a Python syntax check (ast.parse of the editor text in the warm worker; the code is
 * never executed). Example: { ok: false, line: 11, message: "expected ':'" }.
 */
export interface SyntaxCheck {
  ok: boolean;
  /** 1-based line of the first syntax error; null when ok. */
  line: number | null;
  /** Python's message without the "SyntaxError:" prefix ("expected ':'", "invalid syntax"); null when ok. */
  message: string | null;
}

export interface ProblemValidation {
  ok: boolean;
  /** Indexes of tests the reference solution itself fails; those tests must be dropped. */
  badTests: number[];
  /** Reference solution failed to load, or other fatal problem. */
  error: string | null;
}

/**
 * run / judge / validate reject only when the work cannot be done at all: Python failed to load or
 * could not be restarted, or (judge only) the problem itself cannot be judged (no tests, a
 * reference solution that does not load or hangs). Problems with the candidate's code are never
 * rejections: they come back in `fatal` or the per-case `error`. validate() reports reference
 * problems in `ProblemValidation.error` instead of rejecting.
 */
export interface CodeRunner {
  readonly status: RunnerStatus;
  /** Why Python could not load, in plain words, while status is 'error'; null otherwise. */
  readonly lastError: string | null;
  onStatus(cb: (status: RunnerStatus) => void): () => void;
  /** Loads Pyodide in the worker. Idempotent. Call during Setup so the first Run is instant. */
  preload(): Promise<void>;
  /**
   * Runs the problem's examples, then each custom input. A custom input is the argument list as
   * Python literals, e.g. `""` or `[1, 2, 3], 5`.
   */
  run(code: string, problem: Problem, customInputs: string[]): Promise<RunResult>;
  /** Runs every hidden test with a per-test timeout; times the large test against the reference solution. */
  judge(code: string, problem: Problem): Promise<JudgeResult>;
  /** Checks a pasted or generated problem: runs the reference solution against its own tests. */
  validate(problem: Problem): Promise<ProblemValidation>;
  /**
   * v0.3: Python syntax check of `code` (ast.parse in the worker, nothing executed). About 30 ms
   * when Python is loaded and idle. While Run or the judge is busy it uses the idle spare worker
   * when there is one, else it waits its turn; the session gives up after 300 ms and treats the
   * syntax as unknown (CodeFacts.syntax = null). Rejects only when Python is not loaded or failed.
   */
  check(code: string): Promise<SyntaxCheck>;
  dispose(): void;
}

export const RUNNER_LIMITS = {
  /** Per-case wall time for Run and for ordinary hidden tests. */
  caseTimeoutMs: 4000,
  /** Wall time for the large test. */
  largeTimeoutMs: 10000,
  /** Candidate slower than this multiple of the reference on the large test = too slow... */
  slowFactor: 10,
  /** ...but only when it also took at least this long (avoids noise on tiny timings). */
  slowMinMs: 400,
  stdoutMaxChars: 2000,
} as const;
