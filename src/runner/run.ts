// Run: the problem's visible examples, then the candidate's own inputs.

import type { Problem, RunCaseResult, RunResult } from '@/contracts';
import type { Outcome } from './link';
import type { RunCasePayload } from './protocol';
import { crashMessage, createSteps, timedOutMessage } from './steps';
import type { JobContext } from './steps';

interface CasePlan {
  payload: RunCasePayload;
  /** Shown when the case never came back from Python. */
  input: string;
  expected: string | null;
  custom: boolean;
}

function plan(problem: Problem, customInputs: string[]): CasePlan[] {
  const examples = problem.examples.map((example): CasePlan => ({
    payload: { args: example.args, expected: example.expected, input: example.input, compare: problem.compare },
    input: example.input,
    expected: example.output,
    custom: false,
  }));
  const customs = customInputs.map((text): CasePlan => {
    const shown = text.trim();
    // The candidate sees their own text back (`s = "ab"`), not Python's repr of the parsed values.
    return {
      payload: { argsText: text, input: shown || undefined, compare: problem.compare },
      input: shown,
      expected: null,
      custom: true,
    };
  });
  return [...examples, ...customs];
}

function unfinished(item: CasePlan, error: string, ms: number): RunCaseResult {
  return {
    input: item.input,
    output: null,
    expected: item.expected,
    // An example that did not produce the expected value has not passed; a custom input has nothing to compare with.
    ok: item.custom ? null : false,
    stdout: '',
    error,
    ms,
    custom: item.custom,
  };
}

function toCase(out: Outcome<RunCaseResult>, item: CasePlan): RunCaseResult {
  switch (out.kind) {
    case 'ok': return out.value;
    case 'timeout': return unfinished(item, timedOutMessage(out.limitMs), out.limitMs);
    case 'crash': return unfinished(item, crashMessage('running this input', out.message), 0);
    case 'error': return unfinished(item, out.message, 0);
    case 'unavailable': return unfinished(item, `Not run: ${out.message}`, 0);
  }
}

export async function runJob(ctx: JobContext, code: string, problem: Problem, customInputs: string[]): Promise<RunResult> {
  const started = ctx.now();
  const elapsed = (): number => Math.round(ctx.now() - started);
  const steps = createSteps(ctx, { code, functionName: problem.functionName }, 'Your code');

  const loaded = await steps.prepare();
  if (loaded.fatal !== null) return { cases: [], totalMs: elapsed(), fatal: loaded.fatal, timedOut: loaded.timedOut };

  const cases: RunCaseResult[] = [];
  let timedOut = false;
  for (const item of plan(problem, customInputs)) {
    const out = await steps.exec('runCase', item.payload, ctx.limits.caseTimeoutMs);
    if (out.kind === 'timeout') timedOut = true;
    cases.push(toCase(out, item));
  }

  // What the code printed while it loaded (top-level prints) belongs to the first case.
  const first = cases[0];
  if (first && loaded.stdout) first.stdout = (loaded.stdout + first.stdout).slice(0, ctx.limits.stdoutMaxChars);

  return { cases, totalMs: elapsed(), fatal: null, timedOut };
}
