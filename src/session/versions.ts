// Pure helpers around "I'm done": what the policy is told about a hidden-test run, and how a saved
// code version is described in the report.

import type {
  ApproachMatch, CodeReview, JudgeResult, JudgeSummary, JudgeTestResult, Problem, RunResult, SolutionVersion,
} from '@/contracts';

/** 'O(n^2)' → 'O(n²)': the canonical form is for comparing, this one is for reading. */
export function prettyBigO(canonical: string): string {
  return canonical.replace(/\^2/g, '²').replace(/\^3/g, '³');
}

function lastLine(text: string): string {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines[lines.length - 1] ?? text.trim();
}

function failText(test: JudgeTestResult): string {
  if (test.got !== null) return `${test.label}: expected ${test.expected}, got ${test.got}`;
  return `${test.label}: ${test.error ? lastLine(test.error) : 'no result'}`;
}

/** The failing case the report names: the one the interviewer asks about, else the first in order. */
export function firstFailLabel(result: JudgeResult): string | null {
  if (result.fatal) return `did not run: ${lastLine(result.fatal)}`;
  const test = result.shortestFail ?? result.tests.find((t) => !t.ok) ?? null;
  return test ? failText(test) : null;
}

// ITER2-STUB(runner): v0.3 crash facts (shortestFail.crash, crashed) from the harness error text and
// `judgedCode` (docs/briefs/iter2/runner.md). The runner package owns this file this iteration.
export function summarizeJudge(result: JudgeResult, judgedCode?: string): JudgeSummary {
  void judgedCode;
  const fail = result.shortestFail;
  return {
    passed: result.passed,
    total: result.total,
    allPassed: result.allPassed,
    tooSlow: result.tooSlow,
    error: result.fatal,
    shortestFail: fail
      ? {
        input: fail.label,
        expected: fail.expected,
        got: fail.got ?? (fail.error?.startsWith('Timed out') ? 'nothing (it keeps running)'
          : fail.error ? 'an error' : 'no result'),
        edgeId: fail.edgeId,
      }
      : null,
  };
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function complexityText(time: string | null, space: string | null): string {
  const parts: string[] = [];
  if (time) parts.push(`${prettyBigO(time)} time`);
  if (space) parts.push(`${prettyBigO(space)} space`);
  return parts.join(', ');
}

/** 'Sliding window with last-seen indexes · O(n) time, O(k) space', from the cloud review. */
export function reviewLabel(problem: Problem, review: CodeReview): string | null {
  const approach = problem.hidden.approaches.find((a) => a.id === review.approachId);
  const complexity = complexityText(review.time, review.space);
  const parts = [approach ? capitalize(approach.name) : '', complexity].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * A label from the approach the candidate described, used until (or instead of) the cloud review.
 * Skipped when the test run contradicts it: a version that is too slow is not the optimal approach,
 * whatever was said out loud.
 */
export function approachLabel(problem: Problem, match: ApproachMatch | null, tooSlow: boolean): string | null {
  if (!match || match.id === null) return null;
  const approach = problem.hidden.approaches.find((a) => a.id === match.id);
  if (!approach) return null;
  if (tooSlow && approach.tier === 'optimal') return null;
  return `${capitalize(approach.name)} · ${complexityText(approach.time, approach.space)}`;
}

export function makeVersion(args: {
  version: number;
  atSec: number;
  code: string;
  result: JudgeResult | null;
  /** Set when the runner failed. */
  failure: string | null;
  label: string | null;
}): SolutionVersion {
  const { version, atSec, code, result, failure, label } = args;
  if (!result) {
    return {
      version, atSec, code, passed: 0, total: 0, tooSlow: false,
      firstFail: `not tested: ${failure ?? 'the hidden tests could not run'}`,
      label,
    };
  }
  return {
    version, atSec, code,
    passed: result.passed,
    total: result.total,
    tooSlow: result.tooSlow,
    firstFail: firstFailLabel(result),
    label,
  };
}

/** Whether a Run counts as "it works on what I tried" for the policy. */
export function runOk(result: RunResult): boolean {
  if (result.fatal !== null || result.timedOut) return false;
  return result.cases.every((c) => c.error === null && c.ok !== false);
}
