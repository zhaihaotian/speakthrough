// Shared helpers for the policy tests: build events, replay a scenario, and collect what was said.

import type {
  ApproachMatch, CandidateTurn, CodeReview, Decision, InterviewerConfig, InterviewerStyle, JudgeSummary, Policy,
  PolicyEvent, PolicyInit, Problem, UtteranceCategory, UtteranceInfo,
} from '@/contracts';
import { SCENARIO_INIT, SCENARIO_PROBLEM } from '../fixtures/scenarios';
import { createEngine } from './engine';

export const PROBLEM: Problem = SCENARIO_PROBLEM;

export function initWith(
  style: Partial<InterviewerStyle> = {}, config: Partial<InterviewerConfig> = {}, problem: Problem = PROBLEM,
): PolicyInit {
  return {
    problem,
    style: { ...SCENARIO_INIT.style, ...style },
    config: { ...SCENARIO_INIT.config, ...config },
  };
}

/** A policy whose last-resort "same question twice" guard throws, so tests prove it is never needed. */
export function strictPolicy(init: PolicyInit = SCENARIO_INIT): Policy {
  return createEngine(init, {
    onRepeatedQuestion: (line) => {
      throw new Error(`the policy tried to ask the same question twice in a row: ${line}`);
    },
  });
}

/** An utterance dispatched the moment it was heard. */
export function said(
  at: number, category: UtteranceCategory, extra: Partial<Omit<UtteranceInfo, 'category'>> = {},
): PolicyEvent {
  return heard(at, at, category, extra);
}

/** An utterance the candidate finished at `heardAt` that reaches the policy later, at `at`. */
export function heard(
  heardAt: number, at: number, category: UtteranceCategory, extra: Partial<Omit<UtteranceInfo, 'category'>> = {},
): PolicyEvent {
  return {
    kind: 'utterance',
    at,
    heardAt,
    info: { text: `(${category})`, category, also: [], approach: null, time: null, space: null, edgeIds: [], ...extra },
  };
}

export const OPTIMAL: ApproachMatch = { id: 'window-last-seen', quality: 'optimal' };
export const BRUTE: ApproachMatch = { id: 'brute', quality: 'brute' };

/** The hidden tests came back for code version `version`; every test passed unless `result` says otherwise. */
export function judged(at: number, result: Partial<JudgeSummary> = {}, version = 1): PolicyEvent {
  return {
    kind: 'judged',
    at,
    version,
    result: { passed: 13, total: 13, allPassed: true, tooSlow: false, error: null, shortestFail: null, ...result },
  };
}

/** The runner itself failed: there is no result for this version. */
export function unjudged(at: number, version = 1): PolicyEvent {
  return { kind: 'judged', at, version, result: null };
}

export const ABBA = { input: '"abba"', expected: '2', got: '3', edgeId: 'left-backwards' };

export function failing(at: number, shortestFail: JudgeSummary['shortestFail'] = ABBA, version = 1): PolicyEvent {
  return judged(at, { passed: 9, allPassed: false, shortestFail }, version);
}

export function reviewed(at: number, value: CodeReview | null = review(), version = 1): PolicyEvent {
  return { kind: 'reviewed', at, version, review: value };
}

export function review(extra: Partial<CodeReview> = {}): CodeReview {
  return { time: 'O(n)', space: 'O(k)', optimal: true, approachId: 'window-last-seen', quality: [], praise: 'Nice.', ...extra };
}

/** Enough code to count as "started coding". */
export function typed(at: number, lines = 9, chars = 280): PolicyEvent {
  return { kind: 'codeChanged', at, lines, chars };
}

/** Dispatches events in order and returns the decisions. */
export function play(policy: Policy, events: PolicyEvent[]): Decision[] {
  return events.map((event) => policy.dispatch(event));
}

/** Everything the interviewer said, in order. */
export function spoken(decisions: Decision[]): string[] {
  return decisions.flatMap((d) => (d.say === null ? [] : [d.say]));
}

export function moves(decisions: Decision[]): string[] {
  return decisions.map((d) => d.move);
}

/** A started interview: the opening line has been said at t = 0. */
export function begin(init: PolicyInit = SCENARIO_INIT): Policy {
  const policy = strictPolicy(init);
  policy.dispatch({ kind: 'start', at: 0 });
  return policy;
}

/** A copy of the scenario problem with its hidden notes changed. */
export function problemWith(change: (notes: Problem['hidden']) => void): Problem {
  const copy = structuredClone(PROBLEM);
  change(copy.hidden);
  return copy;
}

/** A v0.3 candidate turn built by hand (for scenario tests, not evidence data). */
export function turnOf(
  text: string, category: UtteranceCategory, extra: Partial<UtteranceInfo> = {}, turn: Partial<CandidateTurn> = {},
): CandidateTurn {
  return {
    id: 't', text, draft: text, typed: false, lang: 'en', closedBy: 'silence', startedAt: 0,
    info: { text, category, also: [], approach: null, time: null, space: null, edgeIds: [], ...extra },
    ...turn,
  };
}
