// Wave 8b review fixes.
// - B-1 (hybrid): on the whole evidence session (track S), a cloud reply that says the previous line
//   again behind a lead word ("Got it. ", "Yes. ", "Great. ") and labels the turn an approach gives
//   exactly the lines of the run with no brain: the guard refuses it, so the turn is layer 1's alone.
//   (Wave 12: refused once as a soft guard, and the final attempt's words are still not said.)
// - M-1 (hybrid): the cloud's own question, asked while the gate's approach question stays open, is
//   not the approach question: the answer to it is not held as an attempt ("Go on." 8 s later), it
//   gets a real line within the normal reply time.
// - m-3 (deleted in wave 12: decision P2 drops the guard "yes before a no" in hybrid).
// - m-1, m-2: a fact said again leads with "Got it." ("Okay." can sound like "okay, allowed"); a
//   deflection said again does not lead with "Good question." until its plain leads are used.
// - sameLine: the acknowledgement set aside, but a line that only starts with "I see" keeps its words.
// Each B-1 and M-1 case fails on d8f4a29.

import { beforeAll, describe, expect, it } from 'vitest';
import { AiMissError } from '@/contracts';
import type { BrainIntent, BrainVerdict, TaskIO } from '@/contracts';
import { interviewerLines, replayEvidence } from '@/app/evidenceReplayDriver';
import type { Replay, TurnStep } from '@/app/evidenceReplayDriver';
import { HARD_WHY, SOFT_WHY, decidedSteps, earlierAttemptProblems } from '@/app/evidenceReplayHeld';
import { CODE_V1 } from './fixtures/evidenceCoinChange';
import { sayAgain } from './effectsText';
import { sameLine } from './policy/cues';
import { GO_ON, GO_ON_SHORT } from './policy/talkLines';
import { build } from './testkit/ownerKit';
import { goTo } from './testkit/v3';

type In = TaskIO['interviewerTurn']['in'];

const verdict = (i: In, p: Partial<BrainVerdict>): BrainVerdict => ({
  heard: i.turn.heard || i.turn.draft, kind: 'answer', also: [], answersPending: false, approach: null, time: null, space: null,
  edgeIds: [], answerValue: null, lineRefs: [], act: 'silent', say: null, intent: null, guardNote: null, ...p,
});

const said = (r: Replay): string[] => [
  ...interviewerLines(r).map((l) => `line ${l.t} ${l.text}`),
  ...r.playback.map((p) => `play ${p.from.toFixed(2)}-${p.to?.toFixed(2) ?? 'open'} ${p.text}`),
];

const LEADS = ['Got it. ', 'Yes. ', 'Great. '];
const runs: Record<string, Replay> = {};

describe('B-1: the previous line behind a lead word is refused (evidence replay, track S hybrid)', () => {
  beforeAll(async () => {
    // Wave 10: refused words are no words. The comparison run's model gives no usable words on any
    // turn without being gone ('badOutput', not 'unavailable', which would let layer 1 word replies).
    runs.none = await replayEvidence({ track: 'S', brain: () => new AiMissError('interviewerTurn', 'cloud', 'badOutput', 'no words') });
    for (const lead of LEADS) {
      runs[lead] = await replayEvidence({ track: 'S', brain: ({ input }) => verdict(input, {
        act: 'reply', say: `${lead}${input.brief.lastLine ?? ''}`, intent: 'ack', kind: 'approach',
        approach: { id: 'dp-table', quality: 'optimal' },
      }) });
    }
  }, 240_000);

  it.each(LEADS)('"%s" + the previous line labelled approach: line for line what no brain says', (lead) => {
    const r = runs[lead]!;
    expect(said(r)).toEqual(said(runs.none!));
    // Wave 12 (P2): "repeats a recent line" is a soft guard, so the words are refused once with the
    // reason and asked for again, also on a turn layer 1 alone would let pass in silence; the final
    // attempt's words are still the line said last and are not said either. So the turns are
    // decided as with no brain (their last attempt), and every earlier attempt is unanswered for a
    // soft guard's reason, or a hard one's ("Yes. " in front of a failing value: a turn held over).
    const row = (s: TurnStep) => [s.event.turn.text, s.decision.move, s.decision.say];
    expect(decidedSteps(r).map(row)).toEqual(decidedSteps(runs.none!).map(row));
    expect(earlierAttemptProblems(r, (why) => SOFT_WHY.includes(why) || HARD_WHY.includes(why))).toEqual([]);
  });
});

const GO_ONS: readonly string[] = [...GO_ON, ...GO_ON_SHORT];
const REPLY_WITHIN_SEC = 5;
const ANSWER = 'I think we have an array where each slot holds the fewest coins for that amount';
const OWN_QUESTIONS: [string, string, BrainIntent, string][] = [
  ['probe', 'can you check line 10 for me', 'probe', 'Line 10 looks fine to Python. What do you expect dp of i to hold there?'],
  ['answerCode', 'can you check line 10 for me', 'answerCode', 'Python reads line 10 fine. What do you think it computes?'],
  ['ack', 'I am stuck', 'ack', 'That is okay. What would you store for each amount?'],
];

describe('M-1: the answer to the cloud\'s own question is not an attempt at the approach (hybrid)', () => {
  for (const [name, first, intent, words] of OWN_QUESTIONS) {
    it(`${name}: "${words}" answered at once gets a real line within ${REPLY_WITHIN_SEC} s`, async () => {
      // Wave 10: a silent verdict on the owed answer is no longer layer 1's turn; the other turns get a
      // model that agrees with layer 1 (echo), so a held attempt would still show as its "Go on.".
      const k = build({ track: 'S', echo: true, brain: (i) => (
        (i.turn.heard || i.turn.draft) === first ? verdict(i, { act: 'reply', say: words, intent, kind: 'question' }) : null
      ) });
      const { h } = k;
      await h.start();
      let t = await k.waitQuiet(1.5, 60);
      h.actions.setCode(CODE_V1); await goTo(h, t + 3);
      t = await k.waitQuiet(1.5, k.sec() + 30);
      expect(h.view().lines.filter((l) => l.who === 'interviewer').at(-1)?.text).toMatch(/approach/i);
      await k.say(t, first);
      t = await k.waitQuiet(1.5, k.sec() + 30);
      expect(h.view().lines.filter((l) => l.who === 'interviewer').at(-1)?.text).toBe(words);
      const end = await k.say(t, ANSWER);
      await goTo(h, k.sec() + 20);
      const next = k.plays.find((p) => p.from >= end - 0.01);
      expect(next, 'a line after the answer').toBeDefined();
      expect(next!.from - end).toBeLessThanOrEqual(REPLY_WITHIN_SEC);
      expect(GO_ONS).not.toContain(next!.text);
    }, 60_000);
  }
});

// Wave 12: m-3 ("are negative coins allowed" never hears "Sure. Every coin value is a positive
// integer.") is deleted: its only subject was the guard "yes before a no", which decision P2 drops
// in hybrid (the model's words are said).

describe('sameLine: a lead word is set aside, other words are not', () => {
  it.each([
    ['Got it. There are at most 12 coin values.', 'There are at most 12 coin values.'],
    ['Yes, the amount can be zero.', 'Okay. The amount can be zero.'],
    ['Good question. What do you think?', 'What do you think?'],
    ['Great! How would you solve it, step by step?', 'How would you solve it, step by step?'],
  ])('"%s" repeats "%s"', (a, b) => { expect(sameLine(a, b)).toBe(true); });

  it.each([
    ['I see a bug on line 10.', 'A bug on line 10.'],
    ['Goodness, what is dp of 0?', 'What is dp of 0?'],
    ['Got it.', 'Okay.'],
  ])('"%s" is not "%s"', (a, b) => { expect(sameLine(a, b)).toBe(false); });
});

describe('m-1, m-2: the order of the leads', () => {
  const FACT = 'Every coin value is a positive integer.';
  const DEFLECT = 'What do you think? Walk me through your reasoning.';

  it('a fact said again first leads with "Got it."', () => {
    expect(sayAgain(FACT, [FACT])).toBe(`Got it. ${FACT}`);
  });

  it('a deflection said again three times never leads with "Good question."', () => {
    const said = [DEFLECT];
    for (let n = 0; n < 3; n += 1) said.push(sayAgain(DEFLECT, said, true));
    expect(said.slice(1).some((l) => l.startsWith('Good question.'))).toBe(false);
    expect(new Set(said).size).toBe(said.length);
  });
});
