// SessionView snapshots for the room, taken from the scenes of docs/walkthrough.html (COMMON,
// STEPS_A, STEPS_B) plus the states the walkthrough has no step for (start, cloud mode, no Run,
// a blocked microphone). Used by the tests and by RoomDemo.

import { EMPTY_METER } from '@/contracts';
import type { CoachTip, SessionView, TranscriptLine } from '@/contracts';
import type { MicPermission } from './micText';
import {
  CODE_BRUTE, CODE_BUGGY, CODE_FULL, CODE_PARTIAL, FIXTURE_NOTES, FIXTURE_PROBLEM, PRIVACY_JUDGE, PRIVACY_REVIEW,
  PRIVACY_RUN, PRIVACY_SPEECH, RUN_EXAMPLES, RUN_FAILING, at, check, howto, ivw, judgeAbba, meterOf, sys, tip,
  withIds, you,
} from './fixtureData';
import { v03Fixtures } from './fixturesV03';

export interface RoomFixture {
  id: string;
  title: string;
  /** One line for the demo bar: what to look at. */
  note: string;
  view: SessionView;
  /** What the browser says about the microphone in this scene. Default: allowed. */
  permission?: MicPermission;
}

type LineSeed = Omit<TranscriptLine, 'id'>;

function tips(seeds: Omit<CoachTip, 'id'>[]): CoachTip[] {
  return seeds.map((seed, i) => ({ ...seed, id: `tip-${i + 1}` }));
}

function baseView(): SessionView {
  return {
    id: 'fixture-session',
    status: 'live',
    problem: FIXTURE_PROBLEM,
    style: { format: 'google', strictness: 'strict', allowRun: true },
    elapsedSec: 0,
    totalSec: 45 * 60,
    mic: 'listening',
    liveCaption: '',
    speechLocal: true,
    voiceMuted: false,
    lines: [],
    tips: [],
    hints: { used: 0, max: 5, lastText: null },
    code: FIXTURE_PROBLEM.starterCode,
    version: 0,
    runner: 'ready',
    running: false,
    judging: false,
    runResult: null,
    customInputs: [],
    meter: EMPTY_METER,
    privacyLog: [],
    offline: false,
    onDevice: 'available',
    cloudMode: false,
    headphones: false,
    wrapUp: false,
    debug: { enabled: false, checklist: { hintsUsed: 0, stuckSec: 0 }, notes: null, lastJudge: null, lastMove: null },
    report: { state: 'none', payload: null, report: null, error: null, note: null },
  };
}

function view(patch: Partial<SessionView>): SessionView {
  return { ...baseView(), ...patch };
}

/** Every interviewer line in these scenes was read by the cloud voice: one voice line each. */
function spoken(seeds: LineSeed[]): number {
  return seeds.filter((seed) => seed.who === 'interviewer').length;
}

// ---------- the transcript, built up scene by scene as in the walkthrough ----------

const OPENING: LineSeed[] = [
  ivw('00:05', "Hi, thanks for joining. We have 45 minutes. Here's the problem: given a string, find the length of the longest substring with no repeating characters. Feel free to ask questions, and think out loud as you go.", 'bank'),
];
const THINKING: LineSeed[] = [
  ...OPENING,
  you('00:40', 'Okay, so I need the longest stretch of the string where no character shows up twice…', 'thinking aloud'),
];
const CLARIFY: LineSeed[] = [
  ...THINKING,
  you('01:05', 'Can the string be empty? And is it case-sensitive?', 'question'),
  ivw('01:05', 'Yes, it can be empty. Return 0 in that case. And yes, uppercase and lowercase count as different characters.', 'on_device', 700),
];
const CHIP: LineSeed[] = [
  ...CLARIFY,
  you('01:40', 'Hmm… what if every character is the same?', 'not sure it was a question', { askChip: true }),
];
// Scenario A: straight to the optimal approach.
const A_APPROACH: LineSeed[] = [
  ...CHIP,
  you('02:40', "I think a sliding window works. I keep the last index where each character appeared, and when I see a repeat, I move the left edge past it. That's O(n) time and O(k) space.", 'approach · optimal'),
  ivw('02:40', 'Sounds good. Go ahead and code it.', 'on_device', 500),
];
const A_TIP: LineSeed[] = [
  ...A_APPROACH,
  you('03:20', 'I will use a hash map to remember the place of every char.', 'thinking aloud'),
];
const A_ZH: LineSeed[] = [
  ...A_TIP,
  you('05:10', 'The left edge only moves forward, it never jumps back. Like in "abba".', 'edge case'),
];
// Scenario B: brute force first.
const B_RUN: LineSeed[] = [
  ...CHIP,
  you('03:00', "The simplest way is to try every starting point and extend it until a character repeats. That's O(n²).", 'approach · brute force'),
  ivw('03:00', 'That works. Can you do better?', 'on_device', 600),
  you('03:00', 'Probably. Let me code the brute force first, then improve it.', 'approach'),
  ivw('03:00', 'Sure, go ahead.', 'on_device', 400),
  you('03:40', 'I will use a set to remember the chars I already see.', 'thinking aloud'),
  you('07:30', 'Let me run the examples. Both pass, and the empty string gives 0.', 'thinking aloud'),
];
const B_HINT: LineSeed[] = [
  ...B_RUN,
  you('08:10', "I think I'm done.", 'done coding'),
  sys('08:10', "I'm done · hidden tests ran silently in your browser"),
  ivw('08:10', "It's correct. With up to 100,000 characters, how long would this take? Can you do better?", 'on_device', 600),
  sys('11:00', 'No talking or typing for 90 seconds'),
  ivw('11:00', "Want to talk me through where you're stuck?", 'on_device', 500),
  you('11:00', "I'm not sure how to move the left side when I see a repeat.", 'thinking aloud'),
  ivw('11:00', "Think about it this way: when you see a character that's already in your window, what has to happen to the window?", 'on_device', 600, 1),
];
const B_ABBA: LineSeed[] = [
  ...B_HINT,
  you('11:20', 'Sorry, could you say that more slowly?', 'repeat request'),
  sys('11:20', 'Replaying at 0.8× speed'),
  you('15:30', "Okay, I think this version is O(n), because we only go one time. I'm done.", 'done coding'),
  sys('15:30', "I'm done · hidden tests ran silently in your browser"),
  ivw('15:30', 'Let\'s try one input. What does your code return for "abba"?', 'bank'),
];
const B_OFFLINE: LineSeed[] = [
  ...B_ABBA,
  you('15:30', 'At the second b, left jumps to 2. Then at the last a, left jumps back to 1. Oh, left moved backwards. It returns 3, but the answer is 2.', 'tracing'),
  you('17:30', "I'll only move left forward, never back. I'm done.", 'fix'),
  sys('17:30', "I'm done · all hidden tests passed · code sent to the cloud for a complexity check"),
  ivw('17:30', 'Good. And the space complexity?', 'on_device', 600),
  you('17:30', 'O(k) for the map, where k is the number of distinct characters.', 'complexity'),
  ivw('17:30', 'Right. Follow-up: what if the string came in as a stream, too large to keep in memory?', 'cloud', 3200),
  you('19:00', 'For the stream, can I assume the characters are ASCII?', 'question'),
  ivw('19:00', 'Yes, assume ASCII. How would that change your memory use?', 'on_device', 700),
];
const B_WRAP: LineSeed[] = [
  ...B_OFFLINE,
  ivw('21:30', "That's all I had. How do you think it went?", 'bank'),
];

const TIP_A = tip('03:20', 'remember the place of every char', 'store the last index of each character', 'more precise');
const HOWTO_A = howto('05:10', '左边界只能往右移，不能往回跳', 'The left edge only moves forward. It never jumps back.', ['Left never moves backwards.']);
const TIP_B1 = tip('03:40', 'remember the chars I already see', "keep track of the characters I've already seen", 'tense');
// After a long silence: nothing was said, so the tip has no "You said", only a phrase to try.
const TIP_B2 = tip('11:00', null, 'Let me think about this for a moment.');
const TIP_B3 = tip('15:30', 'because we only go one time', 'because we scan the string once');
const HINT_TEXT = "Think about it this way: when you see a character that's already in your window, what has to happen to the window?";

const abbaView: Partial<SessionView> = {
  elapsedSec: at('15:30'), mic: 'speaking', lines: withIds(B_ABBA), tips: tips([TIP_B1, TIP_B2, TIP_B3]),
  hints: { used: 1, max: 5, lastText: HINT_TEXT }, code: CODE_BUGGY, version: 2, customInputs: ['""'],
  meter: meterOf(17, 0, 'device', spoken(B_ABBA)), privacyLog: [PRIVACY_SPEECH, PRIVACY_RUN, PRIVACY_JUDGE],
};

export const FIXTURES: readonly RoomFixture[] = [
  {
    id: 'start', title: 'Start', note: 'Before the click: one button, a line about headphones, a privacy line that fits the mode.',
    view: view({ status: 'idle', mic: 'off', runner: 'loading' }),
  },
  {
    id: 'preparing', title: 'Preparing', note: 'After the click, while the microphone and Python come up.',
    view: view({ status: 'preparing', mic: 'off', runner: 'loading' }),
  },
  {
    id: 'thinkingAloud', title: 'Thinking aloud', note: 'You think out loud; the interviewer stays quiet. The live caption is in the mic bar.',
    view: view({
      elapsedSec: at('00:40'), lines: withIds(THINKING), meter: meterOf(2, 0, 'device', spoken(THINKING)),
      privacyLog: [PRIVACY_SPEECH],
      liveCaption: '…maybe I can keep a window and grow it to the right…',
    }),
  },
  {
    id: 'clarifying', title: 'A clarifying answer', note: 'A question gets a short answer from the on-device model, with its latency.',
    view: view({
      elapsedSec: at('01:05'), mic: 'speaking', lines: withIds(CLARIFY), meter: meterOf(4, 0, 'device', spoken(CLARIFY)),
      privacyLog: [PRIVACY_SPEECH],
    }),
  },
  {
    id: 'askChip', title: 'The Ask chip', note: 'Not sure it was a question: no interruption, only the chip under the line.',
    view: view({
      elapsedSec: at('01:40'), lines: withIds(CHIP), meter: meterOf(5, 0, 'device', spoken(CHIP)),
      privacyLog: [PRIVACY_SPEECH],
    }),
  },
  {
    id: 'tip', title: 'A phrasing tip', note: 'The coach panel shows "You said → Try" without a sound.',
    view: view({
      elapsedSec: at('03:20'), lines: withIds(A_TIP), tips: tips([TIP_A]), code: CODE_PARTIAL,
      meter: meterOf(8, 0, 'device', spoken(A_TIP)), privacyLog: [PRIVACY_SPEECH],
    }),
  },
  {
    id: 'zhHelp', title: 'Chinese help', note: 'Holding Ctrl+Shift+Space: the caption is Chinese, the coach panel gives the English.',
    view: view({
      elapsedSec: at('05:10'), mic: 'zh', liveCaption: '左边界只能往右移，不能往回跳', lines: withIds(A_ZH),
      tips: tips([TIP_A, HOWTO_A]), code: CODE_PARTIAL, meter: meterOf(9, 0, 'device', spoken(A_ZH)),
      privacyLog: [PRIVACY_SPEECH],
    }),
  },
  {
    id: 'runOutput', title: 'Run output', note: 'Run: both examples and your own input, with the time it took in this browser.',
    view: view({
      elapsedSec: at('07:30'), lines: withIds(B_RUN), tips: tips([TIP_B1]), code: CODE_BRUTE, customInputs: ['""'],
      runResult: RUN_EXAMPLES, meter: meterOf(10, 0, 'device', spoken(B_RUN)), privacyLog: [PRIVACY_SPEECH, PRIVACY_RUN],
    }),
  },
  {
    id: 'runFailing', title: 'Run with errors', note: 'A printed line, an input with no expected value, and a traceback.',
    view: view({
      elapsedSec: at('14:10'), lines: withIds(B_HINT), tips: tips([TIP_B1, TIP_B2]), code: CODE_BUGGY, version: 1,
      customInputs: ['"abba"', '5'], runResult: RUN_FAILING, hints: { used: 1, max: 5, lastText: HINT_TEXT },
      meter: meterOf(15, 0, 'device', spoken(B_HINT)), privacyLog: [PRIVACY_SPEECH, PRIVACY_RUN, PRIVACY_JUDGE],
    }),
  },
  {
    id: 'hint', title: 'A hint', note: 'A check-in first, then one rung of the hint ladder. The Hints card counts it.',
    view: view({
      elapsedSec: at('11:00'), mic: 'speaking', lines: withIds(B_HINT), tips: tips([TIP_B1, TIP_B2]),
      hints: { used: 1, max: 5, lastText: HINT_TEXT }, code: CODE_PARTIAL, version: 1, customInputs: ['""'],
      meter: meterOf(14, 0, 'device', spoken(B_HINT)), privacyLog: [PRIVACY_SPEECH, PRIVACY_RUN, PRIVACY_JUDGE],
    }),
  },
  {
    id: 'abba', title: 'The "abba" question', note: 'Hidden tests failed. The interviewer asks about the shortest failing input; nothing about the tests is shown.',
    view: view(abbaView),
  },
  {
    id: 'offline', title: 'Offline', note: 'The network is gone: the banner shows and the interview carries on.',
    view: view({
      elapsedSec: at('19:00'), offline: true, lines: withIds(B_OFFLINE), tips: tips([TIP_B1, TIP_B2, TIP_B3]),
      hints: { used: 1, max: 5, lastText: HINT_TEXT }, code: CODE_FULL,
      version: 3, customInputs: ['""'],
      // The last answer came after the network dropped, so the browser voice read it: one line fewer.
      meter: meterOf(21, 1, 'device', spoken(B_OFFLINE) - 1),
      privacyLog: [PRIVACY_SPEECH, PRIVACY_RUN, PRIVACY_JUDGE, PRIVACY_REVIEW],
    }),
  },
  {
    id: 'debugOn', title: 'Demo mode', note: 'Debug on: the hidden notes, the interviewer\'s checklist and the hidden-test results appear.',
    view: view({
      ...abbaView,
      debug: {
        enabled: true,
        notes: FIXTURE_NOTES,
        lastJudge: judgeAbba(),
        lastMove: 'askFailingInput',
        checklist: {
          hintsUsed: 1,
          stuckSec: 90,
          clarify: check('01:05', 'candidate', 'asked about empty input and case'),
          approach: check('11:00', 'interviewer', 'brute force → sliding window · 1 hint'),
          complexity: check('15:30', 'candidate', 'v2 time O(n) · you said it'),
          edgeCases: check('01:05', 'candidate', '"" (empty) · you asked'),
          verify: check('07:30', 'candidate', 'ran the examples'),
        },
      },
    }),
  },
  {
    id: 'wrapUp', title: 'Wrap-up', note: 'The self-assessment question: End interview now reads Skip to report.',
    view: view({
      elapsedSec: at('21:30'), mic: 'speaking', lines: withIds(B_WRAP), tips: tips([TIP_B1, TIP_B2, TIP_B3]),
      hints: { used: 1, max: 5, lastText: HINT_TEXT }, code: CODE_FULL, version: 3, wrapUp: true,
      meter: meterOf(23, 1, 'device', spoken(B_WRAP)),
      privacyLog: [PRIVACY_SPEECH, PRIVACY_RUN, PRIVACY_JUDGE, PRIVACY_REVIEW],
      debug: { enabled: false, checklist: { hintsUsed: 1, stuckSec: 90 }, notes: null, lastJudge: null, lastMove: 'selfAssess' },
    }),
  },
  {
    id: 'cloudMode', title: 'Cloud mode', note: 'No on-device model: the tag in the app bar, cloud badges on the lines, nothing on-device in the meter.',
    view: view({
      elapsedSec: at('01:05'), mic: 'speaking', cloudMode: true, onDevice: 'unavailable', speechLocal: false,
      lines: withIds(CLARIFY.map((l) => (l.source === 'on_device' ? { ...l, source: 'cloud' as const, latencyMs: 900 } : l))),
      meter: meterOf(4, 0, 'cloudOnly', spoken(CLARIFY)),
      privacyLog: [
        { t: 0, where: 'cloud', what: 'Cloud mode', data: 'what you say and type' },
        { t: 0, where: 'cloud', what: 'Speech → text', data: 'your voice' },
      ],
    }),
  },
  {
    id: 'practiceNoRun', title: 'Practice, no Run', note: 'Untimed, and the shared-document style: no Run button, trace by hand.',
    view: view({
      elapsedSec: at('03:20'), totalSec: null, style: { format: 'practice', strictness: 'collaborative', allowRun: false },
      lines: withIds(A_TIP), tips: tips([TIP_A]), code: CODE_PARTIAL, meter: meterOf(8, 0, 'device', spoken(A_TIP)),
      privacyLog: [PRIVACY_SPEECH],
    }),
  },
  {
    id: 'micWaiting', title: 'Microphone not allowed yet', note: 'The permission prompt was never answered: the pill and the hint say what to do, and typing works.',
    permission: 'prompt',
    view: view({
      elapsedSec: at('00:40'), mic: 'off', speechLocal: false,
      lines: withIds([...OPENING, you('00:40', 'Can the string be empty?', 'question', { typed: true })]),
      meter: meterOf(1, 0, 'device', spoken(OPENING)),
    }),
  },
  {
    id: 'micBlocked', title: 'Microphone blocked', note: 'No microphone permission: the pill and the hint say so and the text box takes over.',
    permission: 'denied',
    view: view({
      elapsedSec: at('00:40'), mic: 'denied', speechLocal: false, voiceMuted: true,
      lines: withIds([...OPENING, you('00:40', 'Can the string be empty?', 'question', { typed: true })]),
      meter: meterOf(1, 0),
    }),
  },
  ...v03Fixtures(view),
];

/** Throws on a typo, so a test never silently renders the wrong scene. */
export function fixture(id: string): SessionView {
  const found = FIXTURES.find((f) => f.id === id);
  if (!found) throw new Error(`No room fixture named "${id}"`);
  return found.view;
}
