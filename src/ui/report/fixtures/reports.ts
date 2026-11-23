// Report fixtures with the walkthrough's numbers (SCORES_A/B, SOLUTIONS_A/B, REPORT_A/B):
// a full cloud report for each scenario and the short on-device report of scenario A.

import { CHECK_LABELS, DEFAULT_STYLE } from '@/contracts';
import type {
  CheckItem, CheckState, ChecklistRow, Dimension, DimensionScore, MeterSnapshot, Report,
} from '@/contracts';
import { CODE_BRUTE, CODE_BUGGY, CODE_FULL, at } from './transcripts';

export const PROBLEM_ID = 'longest-substring-without-repeating';
export const PROBLEM_TITLE = 'Longest Substring Without Repeating Characters';

function score(dimension: Dimension, value: 1 | 2 | 3 | 4, evidence: string, stamp: string | null): DimensionScore {
  return { dimension, score: value, evidence, atSec: stamp === null ? null : at(stamp) };
}

function check(stamp: string, by: CheckState['by'], detail: string): CheckState {
  return { at: at(stamp), by, detail };
}

function rows(states: Partial<Record<CheckItem, CheckState>>): ChecklistRow[] {
  return (Object.keys(CHECK_LABELS) as CheckItem[]).map((item) => ({
    item, label: CHECK_LABELS[item], state: states[item] ?? null,
  }));
}

// `cloud` is cloud inference only (one complexity check and the report). The interviewer's lines
// read by the cloud voice are counted apart, in `voice`, and still listed under `speak` in byTask.
const HYBRID_A: MeterSnapshot = {
  onDevice: 15, cloud: 2, voice: 7, rule: 0, avgOnDeviceMs: 600, avgCloudMs: 3100, avgVoiceMs: 800,
  byTask: {
    classifyUtterance: { onDevice: 9, cloud: 0, rule: 0 },
    answerClarification: { onDevice: 1, cloud: 0, rule: 0 },
    interviewerReply: { onDevice: 3, cloud: 0, rule: 0 },
    polishEnglish: { onDevice: 1, cloud: 0, rule: 0 },
    howToSay: { onDevice: 1, cloud: 0, rule: 0 },
    reviewCode: { onDevice: 0, cloud: 1, rule: 0 },
    finalReport: { onDevice: 0, cloud: 1, rule: 0 },
    speak: { onDevice: 0, cloud: 7, rule: 0 },
  },
};

const HYBRID_B: MeterSnapshot = {
  onDevice: 23, cloud: 2, voice: 14, rule: 3, avgOnDeviceMs: 600, avgCloudMs: 3200, avgVoiceMs: 800,
  byTask: {
    classifyUtterance: { onDevice: 13, cloud: 0, rule: 2 },
    classifyApproach: { onDevice: 2, cloud: 0, rule: 0 },
    answerClarification: { onDevice: 2, cloud: 0, rule: 0 },
    interviewerReply: { onDevice: 3, cloud: 0, rule: 1 },
    pickHint: { onDevice: 1, cloud: 0, rule: 0 },
    polishEnglish: { onDevice: 1, cloud: 0, rule: 0 },
    howToSay: { onDevice: 1, cloud: 0, rule: 0 },
    reviewCode: { onDevice: 0, cloud: 1, rule: 0 },
    finalReport: { onDevice: 0, cloud: 1, rule: 0 },
    speak: { onDevice: 0, cloud: 14, rule: 0 },
  },
};

const CHECKLIST_A = rows({
  clarify: check('01:05', 'candidate', 'empty input and case, before coding'),
  approach: check('02:40', 'candidate', 'sliding window · you went straight to it'),
  complexity: check('02:40', 'candidate', 'O(n) time, O(k) space · you said it'),
  edgeCases: check('05:10', 'candidate', '"" · you asked · "abba" · you raised it while coding'),
  verify: check('07:00', 'candidate', 'traced "abba" yourself'),
  hiddenTests: check('07:40', 'candidate', '13 / 13 on the first try'),
  followUp: check('09:30', 'interviewer', 'each character at most twice · discussed, not coded'),
});

/** Scenario A, full report. */
export const CLOUD_REPORT_A: Report = {
  id: 'session-a',
  problemId: PROBLEM_ID,
  problemTitle: PROBLEM_TITLE,
  startedAt: Date.UTC(2026, 10, 21, 18, 30),
  durationSec: at('11:00'),
  style: DEFAULT_STYLE,
  source: 'cloud',
  scores: [
    score('clarify', 4, 'Asked about empty input and case before coding.', '01:05'),
    score('solve', 4, 'Went straight to the optimal approach, no hints.', '02:40'),
    score('code', 4, 'Correct on the first try; clear names.', '07:40'),
    score('verify', 4, 'Raised "abba" yourself and traced it before saying done.', '07:00'),
    score('communicate', 3, 'Clear plan up front; needed help with one phrase.', '05:10'),
  ],
  summary: 'A strong session: you agreed the approach and its complexity before writing any code, and you found the tricky case on your own.',
  sayItBetter: [
    { said: 'remember the place of every char', better: 'store the last index of each character', why: 'more precise' },
    { said: 'I explained my idea before coding', better: 'I walked through my approach before coding', why: 'more natural' },
  ],
  nativeWalkthrough: "I'd use a sliding window. I keep a map from each character to the last index where I saw it, and two pointers for the edges of the window. As I move the right edge, if the current character was last seen inside the window, I move the left edge just past that position. The left edge only ever moves forward. After each step I update the best length. That's one pass, so O(n) time, and O(k) space for the map.",
  nextTime: 'Try a harder problem, or switch to the two-problem format: two problems in 40 minutes.',
  checklist: CHECKLIST_A,
  hintsUsed: 0,
  solutions: [
    { version: 1, atSec: at('07:40'), code: CODE_FULL, passed: 13, total: 13, tooSlow: false, firstFail: null, label: 'Sliding window · O(n) time, O(k) space' },
  ],
  followUps: ['What if each character may appear at most twice in the window?'],
  howToSay: [
    { zh: '左边界只能往右移，不能往回跳', en: 'The left edge only moves forward. It never jumps back.', alts: ['Left never moves backwards.'], atSec: at('05:10') },
  ],
  hybrid: HYBRID_A,
  cloudNote: 'Cloud calls: one complexity check, and this report. The hidden notes came with the problem bank. Your code ran in this browser, and your voice was transcribed on this computer.',
  selfAssessment: 'I think it went well. I explained my idea before coding and checked the tricky case.',
};

/** Scenario B, full report: brute force first, one hint, a bug caught by a hidden test. */
export const CLOUD_REPORT_B: Report = {
  id: 'session-b',
  problemId: PROBLEM_ID,
  problemTitle: PROBLEM_TITLE,
  startedAt: Date.UTC(2026, 10, 19, 20, 0),
  durationSec: at('22:00'),
  style: DEFAULT_STYLE,
  source: 'cloud',
  scores: [
    score('clarify', 4, 'Asked about empty input and case before coding.', '01:05'),
    score('solve', 3, 'Started with brute force, reached O(n) after one hint.', '11:00'),
    score('code', 3, 'Readable; v2 first let the window move backwards.', '15:30'),
    score('verify', 3, 'Traced "abba" when asked and fixed the bug yourself.', '15:50'),
    score('communicate', 3, 'Narrated steadily; went quiet when stuck.', '10:50'),
  ],
  summary: 'You got to the optimal solution with one hint and fixed your own bug once you traced the failing input.',
  sayItBetter: [
    { said: 'remember the chars I already see', better: "keep track of the characters I've already seen", why: 'tense' },
    { said: 'because we only go one time', better: 'because we scan the string once', why: 'more natural' },
    { said: '(90 seconds of silence)', better: '“Let me think about this for a moment.”', why: null },
  ],
  nativeWalkthrough: "The simple way is to try every start and extend until a character repeats, which is O(n²). We can do better with a sliding window. I keep the last index of each character. When the character at the right edge was last seen inside the window, I move the left edge just past it, and never backwards. That gives one pass: O(n) time and O(k) space.",
  nextTime: 'Before saying “I\'m done”, trace one tricky input out loud, such as "abba".',
  checklist: rows({
    clarify: check('01:05', 'candidate', 'empty input and case, before coding'),
    approach: check('03:00', 'candidate', 'brute force → sliding window · 1 hint'),
    complexity: check('17:40', 'interviewer', 'O(n) time, O(k) space · space asked by the interviewer'),
    edgeCases: check('15:30', 'interviewer', '"" · you asked · "abba" · caught by a hidden test'),
    verify: check('15:50', 'interviewer', 'traced "abba" when asked'),
    hiddenTests: check('17:30', 'candidate', 'v3: 13 / 13'),
    followUp: check('17:45', 'interviewer', 'input as a stream'),
  }),
  hintsUsed: 1,
  solutions: [
    // The runner counts a correct but too-slow large test as passed, and flags the version as too slow.
    { version: 1, atSec: at('08:10'), code: CODE_BRUTE, passed: 13, total: 13, tooSlow: true, firstFail: null, label: 'Brute force · O(n²) time' },
    // The buggy window fails "abba", "a b c a", "abcbdea" and "tmmzuxt"; the report names the shortest.
    { version: 2, atSec: at('15:30'), code: CODE_BUGGY, passed: 9, total: 13, tooSlow: false, firstFail: '"abba": expected 2, got 3', label: null },
    { version: 3, atSec: at('17:30'), code: CODE_FULL, passed: 13, total: 13, tooSlow: false, firstFail: null, label: 'Sliding window · O(n) time, O(k) space' },
  ],
  followUps: ['What if the string came in as a stream, too large to keep in memory?'],
  howToSay: [
    { zh: '一旦遇到重复的字符，就停止往右扩展', en: 'As soon as I hit a repeated character, I stop extending to the right.', alts: ['I stop expanding once I see a duplicate.'], atSec: at('04:20') },
  ],
  hybrid: HYBRID_B,
  cloudNote: 'Cloud calls: one complexity check of v3, and this report. The hidden notes came with the problem bank. Your code ran in this browser, and your voice was transcribed on this computer.',
  selfAssessment: 'I got there in the end, but I needed one hint, and I missed "abba" at first.',
};

/**
 * Scenario A as the short on-device report (the upload was declined, or the machine was offline):
 * scores from fixed rules, tips collected during the session, nothing the cloud would have written.
 */
export const LOCAL_REPORT_A: Report = {
  ...CLOUD_REPORT_A,
  id: 'session-a-local',
  startedAt: Date.UTC(2026, 10, 22, 9, 15),
  source: 'local',
  scores: [
    score('clarify', 4, 'You asked 2 clarifying questions before coding.', '01:05'),
    score('solve', 4, 'Optimal approach, no hints used.', '02:40'),
    score('code', 4, 'v1 passed all 13 hidden tests on the first try.', '07:40'),
    score('verify', 4, 'You traced an example before saying you were done.', '07:00'),
    score('communicate', 3, 'You spoke in most minutes of the session.', null),
  ],
  summary: 'Scored by fixed rules from the checklist and the hidden tests.',
  sayItBetter: [
    { said: 'remember the place of every char', better: 'store the last index of each character', why: null },
  ],
  // Only the cloud model writes the walkthrough; "next time" comes from a fixed rule.
  nativeWalkthrough: '',
  nextTime: 'Keep narrating while you code: say what the next few lines will do before you type them.',
  hybrid: {
    ...HYBRID_A,
    cloud: 1,
    avgCloudMs: 3000,
    byTask: { ...HYBRID_A.byTask, finalReport: undefined },
  },
  cloudNote: 'Cloud calls: one complexity check. This report was made on this device by fixed rules; your transcript was not sent for it.',
};
