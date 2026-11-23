// What the two walkthrough scenarios share: the step type, the problem, the default interviewer,
// small builders, and steps ①–④, which are the same in both sessions.

import raw from '@/content/problems/longest-substring-without-repeating.json';
import { DEFAULT_ROUTING, DEFAULT_STYLE, totalSecFor } from '@/contracts';
import type {
  ApproachMatch, CheckItem, InterviewPhase, InterviewerMove, JudgeSummary, PendingAsk, PolicyEffect,
  PolicyEvent, PolicyInit, Problem, UtteranceCategory, UtteranceInfo,
} from '@/contracts';

export interface ScenarioExpect {
  move: InterviewerMove;
  /** The canonical line; null when silent or when an effect produces the words. */
  say: string | null;
  effects: PolicyEffect[];
  /** Checklist items this event covers or updates. Their order in Decision.checks is not significant. */
  checks: CheckItem[];
  /** Label for the candidate's line; null for events that are not utterances. */
  tag: string | null;
  /** Exact checklist detail text, for the items worth pinning down. */
  details?: Partial<Record<CheckItem, string>>;
  note?: string;
  askChip?: boolean;
  hintLevel?: number;
  replayRate?: number;
  followUp?: { candidates: number[]; verbalOnly: boolean };
  /** What the interviewer is waiting for after this event. */
  pending?: PendingAsk | null;
  phase?: InterviewPhase;
}

export interface ScenarioStep {
  /** Where this is in the walkthrough: '⑤ 02:40 straight to the optimal approach'. */
  label: string;
  event: PolicyEvent;
  expect: ScenarioExpect;
}

/** The walkthrough's problem, from the bank. */
export const SCENARIO_PROBLEM: Problem = raw as unknown as Problem;

/** Default interviewer: Google format (45 minutes), strict, Run allowed. */
export const SCENARIO_INIT: PolicyInit = {
  problem: SCENARIO_PROBLEM,
  style: DEFAULT_STYLE,
  config: {
    totalSec: totalSecFor(DEFAULT_STYLE.format),
    stuckAfterSec: DEFAULT_ROUTING.interviewer.stuckAfterSec,
    warnAtSecLeft: [...DEFAULT_ROUTING.interviewer.warnAtSecLeft],
    maxHintLevel: DEFAULT_ROUTING.interviewer.maxHintLevel,
  },
};

export const DONE_NOTE = "I'm done · hidden tests ran silently in your browser";
export const WINDOW: ApproachMatch = { id: 'window-last-seen', quality: 'optimal' };
export const BRUTE: ApproachMatch = { id: 'brute', quality: 'brute' };

/**
 * The candidate says something. In the scenarios it reaches the policy the moment it was heard
 * (`heardAt` = `at`); a real controller dispatches it a little later.
 */
export function said(
  at: number, category: UtteranceCategory, text: string, extra: Partial<Omit<UtteranceInfo, 'text' | 'category'>> = {},
): PolicyEvent {
  return {
    kind: 'utterance',
    at,
    heardAt: at,
    info: { text, category, also: [], approach: null, time: null, space: null, edgeIds: [], ...extra },
  };
}

export function quiet(tag: string | null = null): ScenarioExpect {
  return { move: 'silent', say: null, effects: [], checks: [], tag };
}

/** The problem's hidden tests: two examples, six edge cases, four random ones and the large input. */
export const HIDDEN_TESTS = SCENARIO_PROBLEM.hidden.tests.length;

export function passed(tooSlow = false): JudgeSummary {
  return { passed: HIDDEN_TESTS, total: HIDDEN_TESTS, allPassed: true, tooSlow, error: null, shortestFail: null };
}

// Indexes into SCENARIO_PROBLEM.hidden.followUps: the ones the controller "picks" in the scenarios.
export const AT_MOST_TWICE = 0;
export const AS_A_STREAM = 1;
export const RETURN_THE_SUBSTRING = 2;
export const LOWERCASE_ONLY = 4;

// ---- Steps ①–④, the same in both sessions ----

export const COMMON: ScenarioStep[] = [
  {
    label: '① 00:05 the interviewer opens: length, problem, invitation',
    event: { kind: 'start', at: 5 },
    expect: {
      move: 'opening',
      say: "Hi, thanks for joining. We have 45 minutes. Here's the problem: given a string, find the length of "
        + 'the longest substring with no repeating characters. Feel free to ask questions, and think out loud as you go.',
      effects: [], checks: [], tag: null, pending: null, phase: 'discussing',
    },
  },
  {
    label: '② 00:40 thinking aloud: the interviewer stays quiet',
    event: said(40, 'thinking', 'Okay, so I need the longest stretch of the string where no character shows up twice…'),
    expect: quiet('thinking aloud'),
  },
  {
    label: '③ 01:05 a clarifying question is answered at once',
    event: said(65, 'question', 'Can the string be empty? And is it case-sensitive?', { edgeIds: ['empty'] }),
    expect: {
      move: 'answer', say: null, effects: ['answerQuestion'], checks: ['clarify', 'edgeCases'], tag: 'question',
      details: { clarify: 'you asked', edgeCases: 'empty string · you asked' },
    },
  },
  {
    label: '④ 01:40 maybe a question: no interruption, only the chip',
    event: said(100, 'unsure', 'Hmm… what if every character is the same?', { edgeIds: ['all-same'] }),
    expect: {
      move: 'silent', say: null, effects: [], checks: ['edgeCases'], tag: 'not sure it was a question', askChip: true,
      details: { edgeCases: 'empty string · you asked · every character the same · you raised it' },
    },
  },
];
