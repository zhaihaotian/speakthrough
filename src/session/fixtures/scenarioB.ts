// Walkthrough session B (STEPS_B): brute force first, "let me code it", too slow, stuck, one hint,
// a bug that a hidden test catches, the fix, the missing space complexity, then the follow-ups.

import type { CodeReview, JudgeSummary } from '@/contracts';
import {
  AS_A_STREAM, BRUTE, COMMON, DONE_NOTE, LOWERCASE_ONLY, SCENARIO_PROBLEM, passed, quiet, said,
} from './scenarioKit';
import type { ScenarioStep } from './scenarioKit';

const hints = SCENARIO_PROBLEM.hidden.hints;

const REVIEW_B: CodeReview = {
  time: 'O(n)', space: 'O(k)', optimal: true, approachId: 'window-last-seen',
  quality: ['The fix keeps the left edge from moving back.'], praise: 'Good fix.',
};

// The walkthrough's second version lets the left edge jump backwards. It passes both examples and
// fails four hidden tests: "abba", "a b c a", "abcbdea" and "tmmzuxt". "abba" is the shortest.
const ABBA_FAILS: JudgeSummary = {
  passed: 9, total: 13, allPassed: false, tooSlow: false, error: null,
  shortestFail: { input: '"abba"', expected: '2', got: '3', edgeId: 'left-backwards' },
};

export const SCENARIO_B: ScenarioStep[] = [
  ...COMMON,
  {
    label: '⑤ 03:00 brute force with its time complexity: "Can you do better?"',
    event: said(
      180, 'approach',
      "The simplest way is to try every starting point and extend it until a character repeats. That's O(n²).",
      { also: ['complexity'], approach: BRUTE, time: 'O(n^2)' },
    ),
    expect: {
      move: 'pushOptimize', say: 'That works. Can you do better?', effects: [], checks: ['complexity', 'approach'],
      tag: 'approach · brute force', pending: 'optimize',
      details: { approach: 'brute force', complexity: 'O(n²) time · you said it · space still missing' },
    },
  },
  {
    label: '⑤ 03:08 "let me code it first": allowed, never requested',
    event: said(188, 'startCoding', 'Probably. Let me code the brute force first, then improve it.', { also: ['approach'], approach: BRUTE }),
    expect: { move: 'goAhead', say: 'Sure, go ahead.', effects: [], checks: [], tag: 'approach · brute force', pending: null },
  },
  { label: '⑥ 03:30 starts typing', event: { kind: 'codeChanged', at: 210, lines: 4, chars: 120 }, expect: { ...quiet(), phase: 'coding' } },
  {
    label: '⑥ 03:40 narrates while coding',
    event: said(220, 'thinking', 'I will use a set to remember the chars I already see.'),
    expect: quiet('thinking aloud'),
  },
  {
    label: '⑦ 04:20 repeats the English phrase the coach gave (the Chinese itself never reaches the policy)',
    event: said(260, 'thinking', 'As soon as I hit a repeated character, I stop extending to the right.'),
    expect: quiet('thinking aloud'),
  },
  { label: '⑧ 07:20 finishes the brute force', event: { kind: 'codeChanged', at: 440, lines: 10, chars: 291 }, expect: quiet() },
  {
    label: '⑧ 07:30 presses Run: the examples pass',
    event: { kind: 'run', at: 450, ok: true },
    expect: { move: 'silent', say: null, effects: [], checks: ['verify'], tag: null, details: { verify: 'ran the examples' } },
  },
  {
    label: '⑧ 07:35 reads the output aloud',
    event: said(455, 'thinking', 'Let me run the examples. Both pass, and the empty string gives 0.', { edgeIds: ['empty'] }),
    expect: quiet('thinking aloud'),
  },
  {
    label: "⑨ 08:10 \"I think I'm done\" (v1)",
    event: said(490, 'done', "I think I'm done."),
    expect: { move: 'silent', say: null, effects: ['judge'], checks: [], tag: 'done coding', note: DONE_NOTE, phase: 'afterDone' },
  },
  {
    label: '⑨ 08:11 correct but too slow: asked to do better, not to walk through (they ran the examples)',
    event: { kind: 'judged', at: 491, version: 1, result: passed(true) },
    expect: {
      move: 'pushOptimize',
      say: "It's correct. With up to 100,000 characters, how long would this take? Can you do better?",
      effects: [], checks: ['hiddenTests'], tag: null, pending: 'optimize', phase: 'discussing',
      details: { hiddenTests: 'v1: correct, but too slow on a large input' },
    },
  },
  { label: '⑩ 09:00 starts on a second version', event: { kind: 'codeChanged', at: 540, lines: 9, chars: 230 }, expect: { ...quiet(), phase: 'coding' } },
  { label: '⑩ 09:30 last keystroke for a while', event: { kind: 'codeChanged', at: 570, lines: 9, chars: 262 }, expect: quiet() },
  { label: '⑩ 10:00 thirty quiet seconds: nothing yet', event: { kind: 'tick', at: 600 }, expect: quiet() },
  {
    label: '⑩ 11:00 ninety quiet seconds: a check-in, which is not a hint',
    event: { kind: 'tick', at: 660 },
    expect: {
      move: 'checkIn', say: "Want to talk me through where you're stuck?", effects: [], checks: [], tag: null,
      pending: 'checkIn',
    },
  },
  {
    label: '⑩ 11:08 says where: now the first hint, a leading question',
    event: said(668, 'answer', "I'm not sure how to move the left side when I see a repeat."),
    expect: { move: 'hint', say: hints.leading, effects: [], checks: [], tag: 'stuck', hintLevel: 2, pending: null },
  },
  {
    label: '⑪ 11:20 "more slowly": the hint is replayed at 0.8×',
    event: said(680, 'slower', 'Sorry, could you say that more slowly?'),
    expect: { move: 'repeat', say: null, effects: [], checks: [], tag: 'repeat request', replayRate: 0.8 },
  },
  { label: '⑫ 15:20 second version written', event: { kind: 'codeChanged', at: 920, lines: 9, chars: 281 }, expect: quiet() },
  {
    label: '⑫ 15:30 states the new time complexity and says done (v2)',
    event: said(930, 'done', "Okay, I think this version is O(n), because we only go one time. I'm done.", { also: ['complexity'], time: 'O(n)' }),
    expect: {
      move: 'silent', say: null, effects: ['judge'], checks: ['complexity'], tag: 'done coding', note: DONE_NOTE,
      details: { complexity: 'O(n) time · you said it · space still missing' },
    },
  },
  {
    // A failed attempt covers nothing: "Passes hidden tests" keeps what v1 earned, and only the
    // edge case the test caught is noted.
    label: '⑫ 15:31 "abba" fails: the interviewer asks about that input and never says the code is incorrect',
    event: { kind: 'judged', at: 931, version: 2, result: ABBA_FAILS },
    expect: {
      move: 'askFailingInput', say: 'Let\'s try one input. What does your code return for "abba"?', effects: [],
      checks: ['edgeCases'], tag: null, pending: 'failingInput', phase: 'coding',
      details: {
        edgeCases: 'empty string · you asked · every character the same · you raised it · "abba" · caught by a hidden test',
      },
    },
  },
  {
    label: '⑫ 15:45 traces "abba" and finds the bug alone',
    event: said(
      945, 'tracing',
      'At the second b, left jumps to 2. Then at the last a, left jumps back to 1. Oh, left moved backwards. It returns 3, but the answer is 2.',
      { edgeIds: ['left-backwards'] },
    ),
    expect: {
      move: 'silent', say: null, effects: [], checks: ['verify'], tag: 'tracing', pending: null,
      details: { verify: 'ran the examples · traced "abba" when asked' },
    },
  },
  { label: '⑬ 17:20 the fix', event: { kind: 'codeChanged', at: 1040, lines: 9, chars: 302 }, expect: quiet() },
  {
    label: '⑬ 17:30 "I\'m done" (v3)',
    event: said(1050, 'done', "I'll only move left forward, never back. I'm done.", { edgeIds: ['left-backwards'] }),
    expect: { move: 'silent', say: null, effects: ['judge'], checks: [], tag: 'done coding', note: DONE_NOTE },
  },
  {
    label: '⑬ 17:31 all pass: only the space complexity is still missing, so only that is asked',
    event: { kind: 'judged', at: 1051, version: 3, result: passed() },
    expect: {
      move: 'askComplexity', say: 'Good. And the space complexity?', effects: ['review'], checks: ['hiddenTests'],
      tag: null, pending: 'spaceComplexity', details: { hiddenTests: 'v3: 13 / 13' },
    },
  },
  {
    label: '⑬ 17:34 the review arrives while the candidate is thinking: the code is a sliding window now',
    event: { kind: 'reviewed', at: 1054, version: 3, review: REVIEW_B },
    expect: {
      move: 'silent', say: null, effects: [], checks: ['approach'], tag: null, pending: 'spaceComplexity',
      details: { approach: 'brute force → sliding window with last-seen indexes · 1 hint' },
    },
  },
  {
    label: '⑬ 17:40 space complexity given: the follow-up comes next',
    event: said(1060, 'complexity', 'O(k) for the map, where k is the number of distinct characters.', { space: 'O(k)' }),
    expect: {
      move: 'followUp', say: 'Right.', effects: ['pickFollowUp'], checks: ['complexity'], tag: 'complexity',
      followUp: { candidates: [0, 1, 2, 3, 4], verbalOnly: false }, pending: null, phase: 'followUp',
      details: { complexity: 'O(n) time, O(k) space · space asked by the interviewer' },
    },
  },
  {
    label: '⑬ 17:42 the controller asked about the stream',
    event: { kind: 'followUpAsked', at: 1062, index: AS_A_STREAM },
    expect: { ...quiet(), pending: 'followUp' },
  },
  {
    label: '⑭ 19:00 a question about the follow-up is answered (offline in the walkthrough)',
    event: said(1140, 'question', 'For the stream, can I assume the characters are ASCII?'),
    expect: { move: 'answer', say: null, effects: ['answerQuestion'], checks: [], tag: 'question', pending: 'followUp' },
  },
  {
    label: '⑭ 20:00 the follow-up is discussed',
    event: said(1200, 'answer', 'Then the map has at most 128 entries, so the memory stays constant however long the stream is.'),
    expect: {
      move: 'ackFollowUp', say: "Good. That's enough, you don't have to code it.", effects: [], checks: ['followUp'],
      tag: 'follow-up', pending: null,
      details: { followUp: 'the string came in as a stream, too large to keep in… · discussed, not coded' },
    },
  },
  {
    label: 'beyond the walkthrough · 20:04 more than ten minutes left: one more follow-up',
    event: { kind: 'tick', at: 1204 },
    expect: {
      move: 'followUp', say: "Let's try one more.", effects: ['pickFollowUp'], checks: [], tag: null,
      followUp: { candidates: [0, 2, 3, 4], verbalOnly: false }, pending: null,
    },
  },
  {
    label: 'beyond the walkthrough · 20:06 the controller asked about lowercase letters only',
    event: { kind: 'followUpAsked', at: 1206, index: LOWERCASE_ONLY },
    expect: { ...quiet(), pending: 'followUp' },
  },
  {
    label: 'beyond the walkthrough · 21:26 second follow-up discussed',
    event: said(1286, 'answer', 'Yes, an array of 26 integers instead of the map, so constant space.'),
    expect: {
      move: 'ackFollowUp', say: "Good. That's enough, you don't have to code it.", effects: [], checks: ['followUp'],
      tag: 'follow-up', pending: null,
    },
  },
  {
    label: '⑮ 21:30 the interviewer asks for a self-assessment',
    event: { kind: 'tick', at: 1290 },
    expect: {
      move: 'selfAssess', say: "That's all I had. How do you think it went?", effects: [], checks: [], tag: null,
      pending: 'selfAssess', phase: 'wrapUp',
    },
  },
  {
    label: '⑮ 21:45 self-assessment, then "any questions for me?"',
    event: said(1305, 'answer', 'I got there in the end, but I needed one hint, and I missed "abba" at first.'),
    expect: {
      move: 'wrapUp', say: 'Thanks. Do you have any questions for me before we wrap up?', effects: [], checks: [],
      tag: 'self-assessment', pending: 'questions',
    },
  },
  {
    label: '⑯ 21:55 no questions: the session ends and the report is built',
    event: said(1315, 'smallTalk', 'No, thank you.'),
    expect: {
      move: 'ack', say: 'Thanks for your time. Your report is next.', effects: ['finish'], checks: [],
      tag: 'small talk', pending: null, phase: 'ended',
    },
  },
];
