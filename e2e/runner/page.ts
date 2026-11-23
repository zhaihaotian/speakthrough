// Test page for the browser path of the code runner. It only exposes the real runner on
// `window.runnerCheck`; e2e/runner/check.mjs drives it from headless Chrome and judges the results.

import problemJson from '@/content/problems/longest-substring-without-repeating.json';
import type { CodeRunner, JudgeResult, Problem, ProblemValidation, RunResult, RunnerStatus } from '@/contracts';
import { createRunner } from '@/runner';
import { CODE_BRUTE, CODE_BUGGY, CODE_FULL, CODE_HANGS_ALWAYS, CODE_HANGS_ON_ABBA, CODE_PARTIAL } from '@/runner/fixtures/solutions';

const problem = problemJson as unknown as Problem;
const SOLUTIONS = {
  full: CODE_FULL, buggy: CODE_BUGGY, brute: CODE_BRUTE, partial: CODE_PARTIAL, hangs: CODE_HANGS_ALWAYS, hangsOnAbba: CODE_HANGS_ON_ABBA,
};
type SolutionName = keyof typeof SOLUTIONS;

interface Timed<T> {
  ms: number;
  value: T;
}

type SpareState = 'off' | 'none' | 'loading' | 'ready';

// The app's own factory, so the check sees what the app gets (spare worker included). `spare` is
// not in the CodeRunner contract; the runner exposes it for this check.
const runner = createRunner() as CodeRunner & { readonly spare?: SpareState };
const log = document.getElementById('log');
const started = performance.now();
const statuses: Array<{ at: number; status: RunnerStatus }> = [];

function note(line: string): void {
  if (log) log.textContent += `${Math.round(performance.now() - started)} ms  ${line}\n`;
}

runner.onStatus((status) => {
  statuses.push({ at: Math.round(performance.now() - started), status });
  note(`status: ${status}`);
});

async function timed<T>(label: string, work: () => Promise<T>): Promise<Timed<T>> {
  const from = performance.now();
  const value = await work();
  const ms = Math.round(performance.now() - from);
  note(`${label}: ${ms} ms`);
  return { ms, value };
}

const api = {
  status: (): RunnerStatus => runner.status,
  statuses: (): Array<{ at: number; status: RunnerStatus }> => statuses,
  lastError: (): string | null => runner.lastError,
  preload: (): Promise<Timed<void>> => timed('preload', () => runner.preload()),
  run: (name: SolutionName, custom: string[]): Promise<Timed<RunResult>> =>
    timed(`run ${name}`, () => runner.run(SOLUTIONS[name], problem, custom)),
  /** Any source, for one-off probes of what Python does in the browser. */
  runSource: (code: string, custom: string[]): Promise<Timed<RunResult>> => timed('run source', () => runner.run(code, problem, custom)),
  judge: (name: SolutionName): Promise<Timed<JudgeResult>> => timed(`judge ${name}`, () => runner.judge(SOLUTIONS[name], problem)),
  validate: (): Promise<Timed<ProblemValidation>> => timed('validate', () => runner.validate(problem)),
  /** Resolves with the time it took until the runner reported `wanted`. */
  waitFor: (wanted: RunnerStatus): Promise<number> => {
    const from = performance.now();
    return new Promise((resolve) => {
      if (runner.status === wanted) {
        resolve(0);
        return;
      }
      const stop = runner.onStatus((status) => {
        if (status !== wanted) return;
        stop();
        resolve(Math.round(performance.now() - from));
      });
    });
  },
  spare: (): SpareState => runner.spare ?? 'off',
  /** Resolves with the time it took until the spare worker was in state `wanted`, or -1 after `giveUpMs`. */
  waitForSpare: (wanted: SpareState, giveUpMs: number): Promise<number> => {
    const from = performance.now();
    return new Promise((resolve) => {
      const look = (): void => {
        const waited = Math.round(performance.now() - from);
        if ((runner.spare ?? 'off') === wanted) resolve(waited);
        else if (waited >= giveUpMs) resolve(-1);
        else setTimeout(look, 25);
      };
      look();
    });
  },
  online: (): boolean => navigator.onLine,
  dispose: (): void => runner.dispose(),
};

export type RunnerCheckApi = typeof api;

(window as unknown as { runnerCheck: RunnerCheckApi }).runnerCheck = api;
note('page ready');
