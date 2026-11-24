// The hidden-test judge behind "I'm done", and the reference-against-its-own-tests check for
// pasted or generated problems.

import type { HiddenTest, JudgeResult, JudgeTestResult, Problem, ProblemValidation } from '@/contracts';
import { RunnerError } from './protocol';
import type { TestPayload } from './protocol';
import { crashMessage, createSteps, referenceCrash, seconds, timedOutMessage } from './steps';
import type { JobContext, RunnerLimits, Steps } from './steps';

/** What the reference-only pass learned about one test before the candidate's code touches it. */
interface RefInfo {
  label: string;
  expected: string | null;
  refMs: number | null;
  /** Wall time of the whole reference-only call: building the arguments plus running the reference. */
  wallMs: number;
  /** Why this test cannot be judged at all (never the candidate's doing); null when it can. */
  unusable: string | null;
}

// Failures the harness reports about the reference solution itself, not about the candidate.
const REFERENCE_FAULT = /^Reference solution /;

const COULD_NOT_JUDGE = 'The hidden tests could not run';

// Shown by Setup when a pasted or generated problem cannot be used; they quote nothing from the problem.
const TRY_ANOTHER = 'Choose another problem or create this one again.';
export const NO_TESTS = `This problem has no tests, so a solution cannot be checked. ${TRY_ANOTHER}`;
export const NO_REFERENCE = `This problem has no reference solution, so its tests cannot be checked. ${TRY_ANOTHER}`;

/** Pasted and generated problems come from a model: the list may be missing altogether. */
function testsOf(problem: Problem): HiddenTest[] {
  const tests: unknown = (problem.hidden as Partial<Problem['hidden']> | undefined)?.tests;
  return Array.isArray(tests) ? (tests as HiddenTest[]) : [];
}

function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

/** Only used when Python never produced a label (the harness rejected the test or the worker died). */
function fallbackLabel(test: HiddenTest, index: number): string {
  if (test.label) return test.label;
  if (Array.isArray(test.args)) return clip(test.args.map((arg) => JSON.stringify(arg)).join(', '), 60);
  return `test ${index + 1}`;
}

function limitFor(test: HiddenTest, limits: RunnerLimits): number {
  return test.kind === 'large' ? limits.largeTimeoutMs : limits.caseTimeoutMs;
}

function isSlow(ms: number, refMs: number | null, limits: RunnerLimits): boolean {
  return refMs !== null && ms > limits.slowFactor * refMs && ms >= limits.slowMinMs;
}

async function describe(ctx: JobContext, steps: Steps, payload: TestPayload): Promise<RefInfo> {
  const from = ctx.now();
  const out = await steps.exec('referenceFor', payload, limitFor(payload, ctx.limits));
  const wallMs = Math.max(0, ctx.now() - from);
  const unknown = { label: fallbackLabel(payload, payload.index), expected: null, refMs: null, wallMs };
  switch (out.kind) {
    case 'ok': return { label: out.value.label, expected: out.value.expected, refMs: out.value.refMs, wallMs, unusable: null };
    case 'error': return { ...unknown, unusable: `This test could not be set up: ${out.message}` };
    case 'timeout': return { ...unknown, unusable: `The reference solution timed out after ${seconds(out.limitMs)} s` };
    // Worded "The reference solution …" like the timeout, so nothing downstream reads it as the candidate's crash.
    case 'crash': return { ...unknown, unusable: `The reference solution stopped: ${referenceCrash(out.message)}` };
    case 'unavailable': return { ...unknown, unusable: `Not run: ${out.message}` };
  }
}

interface Verdict {
  result: JudgeTestResult;
  /** False when the failure says nothing about the candidate's code (not run, broken test). */
  countsAgainstCandidate: boolean;
}

async function judgeOne(steps: Steps, payload: TestPayload, ref: RefInfo, limits: RunnerLimits): Promise<Verdict> {
  const large = payload.kind === 'large';
  const blank: JudgeTestResult = {
    index: payload.index,
    kind: payload.kind,
    label: ref.label,
    expected: ref.expected ?? ('expected' in payload ? clip(JSON.stringify(payload.expected) ?? '', 120) : ''),
    got: null,
    ok: false,
    error: null,
    ms: 0,
    refMs: large ? ref.refMs : null,
    tooSlow: false,
    edgeId: payload.edgeId ?? null,
  };
  if (ref.unusable !== null) return { result: { ...blank, error: ref.unusable }, countsAgainstCandidate: false };

  // For the large test the harness builds the input and times the reference again inside the same
  // call, before the candidate's code starts. That is not the candidate's time, so the watchdog
  // allows for it (as measured in the reference pass) on top of the limit.
  const allowance = large ? ref.wallMs : 0;
  const out = await steps.exec('judgeTest', payload, limitFor(payload, limits) + allowance);
  switch (out.kind) {
    case 'ok': {
      // The contract keeps the reference time for the large test only.
      const refMs = large ? out.value.refMs ?? ref.refMs : null;
      const result: JudgeTestResult = {
        ...out.value,
        edgeId: out.value.edgeId ?? null,
        refMs,
        tooSlow: large && out.value.ok && isSlow(out.value.ms, refMs, limits),
      };
      return { result, countsAgainstCandidate: !(result.error !== null && REFERENCE_FAULT.test(result.error)) };
    }
    case 'timeout':
      // Never finishing the large input says "too slow", not "wrong": the answer was never seen.
      if (large) return { result: { ...blank, ok: true, ms: out.limitMs - allowance, tooSlow: true }, countsAgainstCandidate: true };
      return { result: { ...blank, error: timedOutMessage(out.limitMs), ms: out.limitMs }, countsAgainstCandidate: true };
    case 'crash':
      return { result: { ...blank, error: crashMessage('running this test', out.message) }, countsAgainstCandidate: true };
    case 'error':
      return { result: { ...blank, error: `This test could not be run: ${out.message}` }, countsAgainstCandidate: false };
    case 'unavailable':
      return { result: { ...blank, error: `Not run: ${out.message}` }, countsAgainstCandidate: false };
  }
}

export async function judgeJob(ctx: JobContext, code: string, problem: Problem): Promise<JudgeResult> {
  const started = ctx.now();
  const elapsed = (): number => Math.round(ctx.now() - started);
  const tests = testsOf(problem);
  // With nothing to run, "0 of 0 passed" would read as "every hidden test passes". That is not a
  // verdict on the code, so there is none: the caller hears that the tests could not run.
  if (tests.length === 0) throw new RunnerError(`${COULD_NOT_JUDGE}: this problem has no tests.`);
  const steps = createSteps(
    ctx,
    { code, functionName: problem.functionName, reference: problem.hidden.referenceSolution },
    'Your code',
  );

  const loaded = await steps.prepare();
  if (loaded.fatal !== null) {
    // `fatal` tells the candidate that their code does not load; a broken reference is not that.
    if (REFERENCE_FAULT.test(loaded.fatal)) throw new RunnerError(`${COULD_NOT_JUDGE}: ${loaded.fatal}`);
    return {
      passed: 0, total: tests.length, allPassed: false, tooSlow: false, fatal: loaded.fatal,
      tests: [], shortestFail: null, totalMs: elapsed(),
    };
  }

  const payloads = tests.map((test, index): TestPayload => ({ ...test, index, compare: problem.compare }));

  // Pass 1, reference only: every test gets its label, expected value and (large test) reference
  // time before the candidate's code runs, so a test that never comes back can still be reported.
  const refs: RefInfo[] = [];
  for (const payload of payloads) refs.push(await describe(ctx, steps, payload));
  // Stopped before the candidate's code ran a single test: there is nothing to report about it.
  const early = steps.stopped();
  if (early !== null) {
    const why = early.by === 'strikes' ? 'the reference solution did not finish on two tests.' : early.message;
    throw new RunnerError(`${COULD_NOT_JUDGE}: ${why}`);
  }

  // Pass 2, the candidate's code, in order.
  const results: JudgeTestResult[] = [];
  let shortestFail: JudgeTestResult | null = null;
  for (const [index, payload] of payloads.entries()) {
    const ref = refs[index] ?? { label: fallbackLabel(payload, index), expected: null, refMs: null, wallMs: 0, unusable: null };
    const { result, countsAgainstCandidate } = await judgeOne(steps, payload, ref, ctx.limits);
    results.push(result);
    const candidateFailure = !result.ok && result.kind !== 'large' && countsAgainstCandidate;
    // Strictly shorter keeps the lowest index on ties.
    if (candidateFailure && (shortestFail === null || result.label.length < shortestFail.label.length)) shortestFail = result;
  }

  // Python went away for good in the middle (it could not be loaded again): a half-judged
  // version must not be presented as a verdict.
  const stopped = steps.stopped();
  if (stopped?.by === 'unavailable') throw new RunnerError(`${COULD_NOT_JUDGE}: ${stopped.message}`);

  const passed = results.filter((result) => result.ok).length;
  return {
    passed,
    total: results.length,
    allPassed: passed === results.length,
    tooSlow: results.some((result) => result.tooSlow),
    fatal: null,
    tests: results,
    shortestFail,
    totalMs: elapsed(),
  };
}

export async function validateJob(ctx: JobContext, problem: Problem): Promise<ProblemValidation> {
  const tests = testsOf(problem);
  if (tests.length === 0) return { ok: false, badTests: [], error: NO_TESTS };
  const reference: unknown = problem.hidden.referenceSolution;
  if (typeof reference !== 'string' || !reference.trim()) return { ok: false, badTests: [], error: NO_REFERENCE };

  const steps = createSteps(
    ctx,
    { functionName: problem.functionName, reference },
    'The reference solution',
  );
  const loaded = await steps.prepare();
  if (loaded.fatal !== null) return { ok: false, badTests: [], error: loaded.fatal };

  const badTests: number[] = [];
  for (const [index, test] of tests.entries()) {
    const out = await steps.exec('validateTest', { ...test, index, compare: problem.compare }, limitFor(test, ctx.limits));
    // A test that was not checked is not trusted either: it is dropped with the failed ones.
    if (out.kind !== 'ok' || !out.value.ok) badTests.push(index);
  }
  // `error` blames the reference solution; Python going away is not the reference's doing.
  const stopped = steps.stopped();
  if (stopped?.by === 'unavailable') throw new RunnerError(`The tests could not be checked: ${stopped.message}`);
  const error = stopped === null ? null : `Validation stopped early: ${stopped.message}`;
  return { ok: error === null && badTests.length === 0, badTests, error };
}
