// v0.3 room scenes, built from the owner's cleaned coin-change session (the shared replay fixture):
// a growing bubble, heard lines with what the recogniser first wrote, a line said partly in
// Chinese, brain replies from the cloud and then the device, and an engine switch. The words come
// only from the fixture's helpers; nothing here invents what the candidate or the model said.

import type { InterviewerView, MeterSnapshot, PublicProblem, SessionView, TranscriptLine } from '@/contracts';
import {
  CODE_V2, EVIDENCE_INTERVIEWER_ITER1, EVIDENCE_SEGMENTS, scriptedBrainTurn, turnLang, turnText,
} from '@/session/fixtures/evidenceCoinChange';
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

/** A closed spoken turn after hearing: the heard text, the draft kept as `heardAs`. */
function heardTurn(lastSeg: number, tag: string): LineSeed {
  const text = turnText(lastSeg, 'heard');
  const draft = turnText(lastSeg, 'draft');
  return {
    t: endOf(lastSeg), who: 'you', text, tag, source: null, latencyMs: null, hintLevel: null, askChip: false,
    typed: false, open: false, stage: 'heard', heardAs: draft === text ? null : draft, heardBy: 'on_device',
    lang: turnLang(lastSeg),
  };
}

/** The brain's scripted reply to that turn, badged with the engine that wrote it. */
function brainReply(lastSeg: number, engine: 'cloud' | 'device', latencyMs: number): LineSeed {
  const turn = scriptedBrainTurn(lastSeg, { engine, latencyMs });
  const say = turn?.verdict.say;
  if (!turn || say == null) throw new Error(`no scripted brain reply for turn ${lastSeg}`);
  return {
    t: endOf(lastSeg), who: 'interviewer', text: say, tag: null, source: engine === 'cloud' ? 'cloud' : 'on_device',
    latencyMs: turn.latencyMs, hintLevel: null, askChip: false, typed: false, words: 'brain',
  };
}

const OPENING = EVIDENCE_INTERVIEWER_ITER1[0];

/** Up to the turn that was said partly in Chinese, answered by the device after the switch. */
const SETTLED: LineSeed[] = [
  {
    t: 0, who: 'interviewer', text: OPENING?.text ?? '', tag: null, source: 'bank', latencyMs: null, hintLevel: null,
    askChip: false, typed: false, words: 'bank',
  },
  heardTurn(2, 'question'),
  brainReply(2, 'cloud', 1100),
  heardTurn(3, 'question'),
  brainReply(3, 'cloud', 1300),
  heardTurn(25, 'approach · optimal'),
  brainReply(25, 'cloud', 1500),
  heardTurn(34, 'code question'),
  brainReply(34, 'device', 1900),
  heardTurn(36, 'code question'),
  brainReply(36, 'device', 2100),
];

/** "I think I finished", still being spoken: the draft so far, growing in place. */
const GROWING: LineSeed = {
  t: endOf(37), who: 'you', text: EVIDENCE_SEGMENTS[37]?.draft ?? '', tag: null, source: null, latencyMs: null,
  hintLevel: null, askChip: false, typed: false, open: true, stage: 'draft', heardAs: null, heardBy: null, lang: 'en',
};

/** The same turn closed, before hearing has replaced the draft: the brain is now at work on it. */
const CLOSED_DRAFT: LineSeed = { ...GROWING, open: false, tag: 'done coding' };

/**
 * The cloud missed two turns in a row, turns 30 and 33, which this scene leaves out (layer 1
 * answered both: the meter's two `rule` interviewer turns). From the turn about line 11 on, the
 * brain runs on Gemini Nano. No addressed turn shown here goes without a reply (A17, A20).
 */
export const EVIDENCE_SWITCH: NonNullable<InterviewerView['lastSwitch']> = {
  at: endOf(33) * 1000, from: 'cloud', to: 'device', reason: 'misses',
};

function lines(seeds: LineSeed[]): TranscriptLine[] {
  return seeds.map((seed, i) => ({ ...seed, id: `ev-${i + 1}` }));
}

/**
 * Counts that fit the scene: every closed spoken turn heard on the device; three cloud and two
 * device brain calls; two layer-1 replies to the missed turns the scene leaves out.
 */
const METER: MeterSnapshot = {
  onDevice: 8, cloud: 3, voice: 5, rule: 2, avgOnDeviceMs: 1400, avgCloudMs: 1300, avgVoiceMs: 800,
  byTask: {
    hearTurn: { onDevice: 5, cloud: 0, rule: 0 },
    interviewerTurn: { onDevice: 2, cloud: 3, rule: 2 },
    polishEnglish: { onDevice: 1, cloud: 0, rule: 0 },
    speak: { onDevice: 0, cloud: 5, rule: 0 },
  },
};

const PRIVACY: SessionView['privacyLog'] = [
  { t: 0, where: 'device', what: 'Hearing', data: 'your voice (one turn)' },
  { t: endOf(2), where: 'cloud', what: 'Interviewer turn', data: 'your words + code + test results' },
  { t: endOf(34), where: 'device', what: 'Interviewer turn', data: 'your words + code' },
  { t: endOf(36), where: 'device', what: 'Interviewer turn', data: 'your words + code' },
];

/** The v0.3 scenes; `view` is the base-view builder of fixtures.ts. */
export function v03Fixtures(view: (patch: Partial<SessionView>) => SessionView): RoomFixture[] {
  const shared: Partial<SessionView> = {
    problem: COIN_PROBLEM, style: { format: 'practice', strictness: 'strict', allowRun: true }, totalSec: null,
    headphones: true, code: CODE_V2, version: 1, meter: METER, privacyLog: PRIVACY,
    zh: { state: 'downloading', fraction: 0.42 },
    audio: { capture: 'live', trackFed: true, punctuation: false, reason: null },
  };
  const interviewer = (thinking: boolean): InterviewerView => ({
    mode: 'hybrid', thinking, engine: 'device', lastSwitch: EVIDENCE_SWITCH,
  });
  return [
    {
      id: 'v03Growing', title: 'v0.3: one bubble per turn',
      note: 'Coin change, hybrid. The open turn grows in place in a lighter tone; hover a settled line to see what was first heard.',
      view: view({
        ...shared, elapsedSec: Math.ceil(endOf(37)), mic: 'listening', turnOpen: true,
        lines: lines([...SETTLED, GROWING]), interviewer: interviewer(false),
      }),
    },
    {
      id: 'v03Thinking', title: 'v0.3: interviewer thinking',
      note: 'The turn closed; while the brain works the room says so, silently. The engine banner says why it runs on this device.',
      view: view({
        ...shared, elapsedSec: Math.ceil(endOf(37)) + 1, mic: 'thinking', turnOpen: false,
        lines: lines([...SETTLED, CLOSED_DRAFT]), interviewer: interviewer(true),
      }),
    },
  ];
}
