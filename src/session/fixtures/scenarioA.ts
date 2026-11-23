// Walkthrough session A (STEPS_A): the candidate goes straight to the optimal approach, states the
// complexity, raises and traces "abba" unprompted, and passes every hidden test on the first try.

import type { CodeReview } from '@/contracts';
import { AT_MOST_TWICE, COMMON, DONE_NOTE, RETURN_THE_SUBSTRING, WINDOW, passed, quiet, said } from './scenarioKit';
import type { ScenarioStep } from './scenarioKit';

const REVIEW_A: CodeReview = {
  time: 'O(n)', space: 'O(k)', optimal: true, approachId: 'window-last-seen',
  quality: ['Clear names, one pass, no dead code.'], praise: "Nice, that's clean.",
};

export const SCENARIO_A: ScenarioStep[] = [
  ...COMMON,
  {
    label: '⑤ 02:40 optimal approach with its complexity: go ahead, no brute force asked for',
    event: said(
      160, 'approach',
      "I think a sliding window works. I keep the last index where each character appeared, and when I see a repeat, "
      + "I move the left edge past it. That's O(n) time and O(k) space.",
      { also: ['complexity'], approach: WINDOW, time: 'O(n)', space: 'O(k)' },
    ),
    expect: {
      move: 'goAhead', say: 'Sounds good. Go ahead and code it.', effects: [], checks: ['complexity', 'approach'],
      tag: 'approach · optimal', pending: null,
      details: {
        approach: 'sliding window with last-seen indexes · you went straight to it',
        complexity: 'O(n) time, O(k) space · you said it',
      },
    },
  },
  { label: '⑥ 03:15 starts typing', event: { kind: 'codeChanged', at: 195, lines: 5, chars: 130 }, expect: { ...quiet(), phase: 'coding' } },
  {
    label: '⑥ 03:20 narrates while coding (the English coach reacts, the interviewer does not)',
    event: said(200, 'thinking', 'I will use a hash map to remember the place of every char.'),
    expect: quiet('thinking aloud'),
  },
  { label: '⑥ 04:40 keeps typing', event: { kind: 'codeChanged', at: 280, lines: 9, chars: 262 }, expect: quiet() },
  {
    label: '⑦ 05:10 raises "abba" while coding (after asking how to say it in Chinese)',
    event: said(310, 'edgeCase', 'The left edge only moves forward, it never jumps back. Like in "abba".', { edgeIds: ['left-backwards'] }),
    expect: {
      move: 'silent', say: null, effects: [], checks: ['edgeCases'], tag: 'edge case',
      details: { edgeCases: 'empty string · you asked · every character the same · you raised it · "abba" · you raised it while coding' },
    },
  },
  { label: '⑧ 06:50 finishes the code', event: { kind: 'codeChanged', at: 410, lines: 9, chars: 302 }, expect: quiet() },
  {
    label: '⑧ 07:00 traces "abba" unprompted',
    event: said(
      420, 'tracing',
      'Let me trace "abba". At the second b, left moves to 2. At the last a, its last index is 0, which is before left, so left stays. Best is 2. Good.',
      { edgeIds: ['left-backwards'] },
    ),
    expect: {
      move: 'silent', say: null, effects: [], checks: ['verify'], tag: 'tracing',
      details: { verify: 'traced "abba" yourself' },
    },
  },
  {
    label: "⑨ 07:40 \"I think I'm done\": the hidden tests run silently",
    event: said(460, 'done', "I think I'm done."),
    expect: { move: 'silent', say: null, effects: ['judge'], checks: [], tag: 'done coding', note: DONE_NOTE, phase: 'afterDone' },
  },
  {
    label: '⑨ 07:41 all tests pass: nothing left to ask, so only the cloud review is requested',
    event: { kind: 'judged', at: 461, version: 1, result: passed() },
    expect: {
      move: 'silent', say: null, effects: ['review'], checks: ['hiddenTests'], tag: null, pending: null,
      details: { hiddenTests: '13 / 13 on the first try' },
    },
  },
  {
    label: '⑨ 07:44 the review arrives: the first thing the interviewer says is the follow-up',
    event: { kind: 'reviewed', at: 464, version: 1, review: REVIEW_A },
    expect: {
      move: 'followUp', say: "Nice, that's clean.", effects: ['pickFollowUp'], checks: [], tag: null,
      followUp: { candidates: [0, 1, 2, 3, 4], verbalOnly: false }, pending: null, phase: 'followUp',
    },
  },
  {
    label: '⑨ 07:45 the controller asked "each character at most twice"',
    event: { kind: 'followUpAsked', at: 465, index: AT_MOST_TWICE },
    expect: { ...quiet(), pending: 'followUp' },
  },
  {
    label: '⑩ 09:30 the follow-up is discussed out loud; that is enough',
    event: said(570, 'answer', "I'd keep a count for each character instead of the last index, and move the left edge while any count is above two. Still O(n).", { time: 'O(n)' }),
    expect: {
      move: 'ackFollowUp', say: "Good. That's enough, you don't have to code it.", effects: [], checks: ['followUp'],
      tag: 'follow-up', pending: null,
      details: { followUp: 'each character may appear at most twice in the window · discussed, not coded' },
    },
  },
  {
    label: 'beyond the walkthrough · 09:34 plenty of time left: one more follow-up',
    event: { kind: 'tick', at: 574 },
    expect: {
      move: 'followUp', say: "Let's try one more.", effects: ['pickFollowUp'], checks: [], tag: null,
      followUp: { candidates: [1, 2, 3, 4], verbalOnly: false }, pending: null,
    },
  },
  {
    label: 'beyond the walkthrough · 09:36 the controller asked for the substring itself',
    event: { kind: 'followUpAsked', at: 576, index: RETURN_THE_SUBSTRING },
    expect: { ...quiet(), pending: 'followUp' },
  },
  {
    label: 'beyond the walkthrough · 10:26 second follow-up discussed',
    event: said(626, 'answer', "I'd remember where the best window starts whenever it gets longer, and slice once at the end."),
    expect: {
      move: 'ackFollowUp', say: "Good. That's enough, you don't have to code it.", effects: [], checks: ['followUp'],
      tag: 'follow-up', pending: null,
    },
  },
  {
    label: '⑪ 10:30 the interviewer asks for a self-assessment',
    event: { kind: 'tick', at: 630 },
    expect: {
      move: 'selfAssess', say: "That's all I had. How do you think it went?", effects: [], checks: [], tag: null,
      pending: 'selfAssess', phase: 'wrapUp',
    },
  },
  {
    label: '⑪ 10:45 self-assessment, then "any questions for me?"',
    event: said(645, 'answer', 'I think it went well. I explained my idea before coding and checked the tricky case.'),
    expect: {
      move: 'wrapUp', say: 'Thanks. Do you have any questions for me before we wrap up?', effects: [], checks: [],
      tag: 'self-assessment', pending: 'questions',
    },
  },
  {
    label: '⑫ 10:55 no questions: the session ends and the report is built',
    event: said(655, 'smallTalk', "No, I'm good. Thank you."),
    expect: {
      move: 'ack', say: 'Thanks for your time. Your report is next.', effects: ['finish'], checks: [],
      tag: 'small talk', pending: null, phase: 'ended',
    },
  },
];
