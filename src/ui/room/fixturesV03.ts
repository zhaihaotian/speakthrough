// The coin-change scenes, built from the owner's cleaned coin-change session (the shared replay
// fixture): a caption growing in its bubble, a line said partly in Chinese, and the interviewer
// model's replies. The words come only from the fixture's helpers; nothing here invents what the
// candidate or the model said.

import type { InterviewerView, MeterSnapshot, PublicProblem, SessionView, TranscriptLine } from '@/contracts';
import { CODE_V2, EVIDENCE_OPENING, EVIDENCE_SEGMENTS, scriptedReply, turnLang, turnText } from '@/session/fixtures/evidenceCoinChange';
import type { RoomFixture } from './fixtures';

export const COIN_PROBLEM: PublicProblem = {
  id: 'coin-change',
  title: 'Coin Change',
  difficulty: 'medium',
  topics: ['dynamic programming', 'breadth-first search', 'arrays'],
  source: 'bank',
  statement:
    'You have coins of the values listed in `coins`, with an unlimited supply of each value. Return the smallest '
    + 'number of coins that add up to exactly `amount`, or -1 if no combination of coins does.',
  spoken: 'you have coins of a few given values, as many of each as you like, and a target amount.',
  examples: [
    { args: [[1, 5, 10], 27], expected: 5, input: 'coins = [1, 5, 10], amount = 27', output: '5', explain: '10 + 10 + 5 + 1 + 1.' },
  ],
  entry: 'def coin_change(coins: list[int], amount: int) -> int',
  functionName: 'coin_change',
  starterCode: 'def coin_change(coins: list[int], amount: int) -> int:\n    pass\n',
  compare: 'exact',
  speechPhrases: ['dynamic programming', 'bottom up', 'base case'],
};

type LineSeed = Omit<TranscriptLine, 'id'>;

/** When the turn ending with segment `lastSeg` closed (seconds since the start). */
function endOf(lastSeg: number): number {
  return EVIDENCE_SEGMENTS[lastSeg]?.endedAt ?? 0;
}

/** A closed spoken turn: its final text. */
function heardTurn(lastSeg: number, tag: string): LineSeed {
  return {
    t: endOf(lastSeg), who: 'you', text: turnText(lastSeg, 'heard'), tag, source: null, latencyMs: null, hintLevel: null,
    askChip: false, typed: false, open: false, stage: 'heard', heardBy: 'on_device', lang: turnLang(lastSeg),
  };
}

/** The interviewer model's scripted reply to that turn. */
function reply(lastSeg: number, latencyMs: number): LineSeed {
  const say = scriptedReply(lastSeg);
  if (say === null) throw new Error(`no scripted reply for turn ${lastSeg}`);
  return {
    t: endOf(lastSeg), who: 'interviewer', text: say, tag: null, source: 'cloud', latencyMs, hintLevel: null,
    askChip: false, typed: false, words: 'brain',
  };
}

/** Up to the turn that was said partly in Chinese, and its reply. */
const SETTLED: LineSeed[] = [
  {
    t: 0, who: 'interviewer', text: EVIDENCE_OPENING, tag: null, source: 'bank', latencyMs: null, hintLevel: null,
    askChip: false, typed: false, words: 'bank',
  },
  heardTurn(2, 'question'),
  reply(2, 1100),
  heardTurn(3, 'question'),
  reply(3, 1300),
  heardTurn(25, 'approach · optimal'),
  reply(25, 1500),
  heardTurn(34, 'code question'),
  reply(34, 1200),
];

/** "I think I finished", still being spoken: the caption so far, growing in place. */
const GROWING: LineSeed = {
  t: endOf(37), who: 'you', text: EVIDENCE_SEGMENTS[37]?.heard ?? '', tag: null, source: null, latencyMs: null,
  hintLevel: null, askChip: false, typed: false, open: true, stage: 'draft', heardBy: null, lang: 'en',
};

/** The same turn closed: its final text, while the interviewer model is at work on it. */
const CLOSED: LineSeed = { ...GROWING, open: false, stage: 'heard', heardBy: 'on_device', tag: 'done coding' };

function lines(seeds: LineSeed[]): TranscriptLine[] {
  return seeds.map((seed, i) => ({ ...seed, id: `ev-${i + 1}` }));
}

/** Counts that fit the scene: every closed spoken turn heard and cleaned up on the device; four interviewer replies. */
const METER: MeterSnapshot = {
  onDevice: 9, cloud: 4, voice: 5, avgOnDeviceMs: 1400, avgCloudMs: 1300, avgVoiceMs: 800,
  byTask: {
    hearTurn: { onDevice: 5, cloud: 0 },
    interviewerAct: { onDevice: 0, cloud: 4 },
    refineTurn: { onDevice: 3, cloud: 0 },
    polishEnglish: { onDevice: 1, cloud: 0 },
    speak: { onDevice: 0, cloud: 5 },
  },
};

const CALLS: SessionView['privacyLog'] = [
  { t: endOf(2), where: 'device', what: 'Hearing', data: 'your voice (one turn)' },
  { t: endOf(2), where: 'cloud', what: 'Interviewer turn', data: 'your words + code + test results' },
  { t: endOf(34), where: 'device', what: 'Hearing', data: 'your voice (one turn)' },
  { t: endOf(34), where: 'cloud', what: 'Interviewer turn', data: 'your words + code + test results' },
];

/** The coin-change scenes; `view` is the base-view builder of fixtures.ts. */
export function v03Fixtures(view: (patch: Partial<SessionView>) => SessionView): RoomFixture[] {
  const shared: Partial<SessionView> = {
    problem: COIN_PROBLEM, code: CODE_V2, version: 1, meter: METER, privacyLog: CALLS,
  };
  const interviewer = (thinking: boolean): InterviewerView => ({ thinking });
  return [
    {
      id: 'v03Growing', title: 'One bubble per turn',
      note: 'Coin change. The open turn grows in place in a lighter tone, from the chosen engine\'s captions.',
      view: view({
        ...shared, elapsedSec: Math.ceil(endOf(37)), mic: 'listening', turnOpen: true,
        lines: lines([...SETTLED, GROWING]), interviewer: interviewer(false),
      }),
    },
    {
      id: 'v03Thinking', title: 'Interviewer thinking',
      note: 'The turn closed; while the interviewer model works the room says so, silently.',
      view: view({
        ...shared, elapsedSec: Math.ceil(endOf(37)) + 1, mic: 'thinking', turnOpen: false,
        lines: lines([...SETTLED, CLOSED]), interviewer: interviewer(true),
      }),
    },
  ];
}
