// Pure helpers around "I'm done": what the policy is told about a hidden-test run, and how a saved
// code version is described in the report.

import type {
  ApproachMatch, CodeReview, CrashInfo, JudgeResult, JudgeSummary, JudgeTestResult, Problem, RunResult, SolutionVersion,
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

/** CrashInfo.lineText and CodeFacts line texts are cut to this length. */
export const LINE_TEXT_MAX = 120;

export function clipLine(text: string): string {
  return text.length <= LINE_TEXT_MAX ? text : `${text.slice(0, LINE_TEXT_MAX - 1)}…`;
}

// The harness's frame lines: "  line 10, in coin_change" (only frames of the candidate's file).
const FRAME = /^\s+line (\d+), in .+$/;
// "IndexError: list index out of range", "ZeroDivisionError", "module.Error: text".
const HEAD = /^([A-Za-z_][\w.]*)(?::\s?([\s\S]*))?$/;
const TIMED_OUT = /^Timed out after /;
// Failures that are not the candidate's doing (judge.ts): never counted as a crash of their code.
// "The reference solution timed out / stopped" and "Reference solution …" are the reference's fault;
// "Python stopped while running the reference solution" is the wording of judges before v0.3.
const NOT_THEIR_CODE = /^(Not run: |Reference solution |The reference solution |This test could not be |Python stopped while running the reference solution)/;

/**
 * How one test crashed, from the harness error text: `"<Type>: <message>"`, then up to three frames
 * of the candidate's file, innermost last. `lineText` is that line of the judged code (the editor
 * may have changed since). null when the text says nothing about the candidate's code.
 */
export function parseCrash(error: string, judgedCode?: string): CrashInfo | null {
  if (NOT_THEIR_CODE.test(error)) return null;
  if (TIMED_OUT.test(error)) return { type: 'Timeout', message: '', line: null, lineText: null };
  const rows = error.replace(/\r\n?/g, '\n').split('\n');
  let line: number | null = null;
  while (rows.length > 0 && rows[rows.length - 1]?.trim() === '') rows.pop();
  // Frames are at the end; the innermost is the last one.
  let cut = rows.length;
  while (cut > 0 && FRAME.test(rows[cut - 1] ?? '')) cut -= 1;
  const innermost = rows[rows.length - 1];
  if (cut < rows.length && innermost !== undefined) line = Number(FRAME.exec(innermost)?.[1]);
  const head = rows.slice(0, cut).join('\n').trim();
  const match = HEAD.exec(head);
  // A crash the runner words itself ("Python stopped while running this test: ...") has no class name.
  const type = match ? (match[1] ?? 'Error') : 'Error';
  const message = match ? (match[2] ?? '').trim() : head;
  return { type, message, line, lineText: line === null ? null : lineOf(judgedCode, line) };
}

function lineOf(code: string | undefined, line: number): string | null {
  if (code === undefined || line < 1) return null;
  const text = code.split(/\r\n?|\n/)[line - 1];
  return text === undefined ? null : clipLine(text.trim());
}

/**
 * What the policy is told about a hidden-test run. v0.3: `shortestFail.crash` says how that test
 * crashed (null for a wrong returned value) and `crashed` counts the failing tests that raised or
 * timed out; `judgedCode` gives the crash its line text. The older fields are as in v0.2.
 */
export function summarizeJudge(result: JudgeResult, judgedCode?: string): JudgeSummary {
  const fail = result.shortestFail;
  const crashed = result.tests.filter((t) => !t.ok && t.got === null && t.error !== null && parseCrash(t.error) !== null).length;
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
        crash: fail.got === null && fail.error ? parseCrash(fail.error, judgedCode) : null,
      }
      : null,
    crashed,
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
