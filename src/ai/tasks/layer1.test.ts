// Layer 1 against the evidence session: the cue rules (classifyUtterance + classifyApproach with
// ruleOnly) must give exactly the fixture's layer-1 info for every evidence turn, on the heard text
// (track S) and on the draft (track R), in every context the turn can arrive in.

import { describe, expect, it } from 'vitest';
import type { PendingAsk, TaskIO, UtteranceInfo } from '@/contracts';
import { FILLER_WORDS } from '@/contracts';
import problem from '@/content/problems/coin-change.json';
import { LAYER1, layer1Info, turnText } from '@/session/fixtures/evidenceCoinChange';
import { createFakeAiClient } from '../fake';
import { recordingMeter } from '../testing';
import { answerClarification } from './answerClarification';
import { asksAboutCode, checksIdea, asksWhatYouMean, fillerOnly, soundsFrustrated, willRunFirst } from './cues';

interface Hidden {
  edgeCases: { id: string; label: string; keywords: string[] }[];
  approaches: { id: string; name: string; summary: string; tier: 'brute' | 'better' | 'optimal'; keywords: string[] }[];
}
const HIDDEN = (problem as unknown as { hidden: Hidden }).hidden;

/**
 * The contexts each turn can arrive in during the v0.3 replay (pending question, code started).
 * Turns after t=174 arrive with code in the editor; the interviewer's open question differs by
 * track and by policy wording, so every plausible one is tried.
 */
const CONTEXTS: Record<number, { pending: PendingAsk | null; coding: boolean }[]> = {
  2: [{ pending: null, coding: false }],
  3: [{ pending: null, coding: false }],
  10: [{ pending: null, coding: false }],
  16: [{ pending: null, coding: false }],
  18: [{ pending: null, coding: false }],
  21: [{ pending: null, coding: true }],
  22: [{ pending: null, coding: true }, { pending: 'approach', coding: true }, { pending: null, coding: false }],
  25: [{ pending: null, coding: true }, { pending: 'approach', coding: true }],
  26: [{ pending: null, coding: true }, { pending: 'approach', coding: true }],
  27: [{ pending: null, coding: true }, { pending: 'complexity', coding: true }],
  29: [{ pending: null, coding: true }, { pending: 'complexity', coding: true }],
  30: [{ pending: null, coding: true }, { pending: 'complexity', coding: true }],
  33: [{ pending: 'failingInput', coding: true }],
  34: [{ pending: null, coding: true }, { pending: 'failingInput', coding: true }],
  36: [{ pending: null, coding: true }, { pending: 'failingInput', coding: true }],
  37: [{ pending: null, coding: true }],
  38: [{ pending: 'failingInput', coding: true }],
  39: [{ pending: null, coding: true }, { pending: 'failingInput', coding: true }],
};

const client = createFakeAiClient({ meter: recordingMeter(), sessionClock: () => 0 });

async function layer1(text: string, ctx: { pending: PendingAsk | null; coding: boolean }): Promise<UtteranceInfo> {
  const input: TaskIO['classifyUtterance']['in'] = { utterance: text, recent: [], pending: ctx.pending, coding: ctx.coding, edgeCases: HIDDEN.edgeCases };
  const { value, source } = await client.run('classifyUtterance', input, { ruleOnly: true });
  expect(source).toBe('rule');
  const approach = value.category === 'approach' || value.also.includes('approach')
    ? (await client.run('classifyApproach', { utterance: text, recent: [], approaches: HIDDEN.approaches }, { ruleOnly: true })).value
    : null;
  return { text, category: value.category, also: value.also, approach, time: value.time, space: value.space, edgeIds: value.edgeIds };
}

describe('layer 1 on the evidence turns (classifyUtterance + classifyApproach, ruleOnly)', () => {
  it('every turn with a layer-1 row has a context here', () => {
    expect(Object.keys(CONTEXTS).sort()).toEqual(Object.keys(LAYER1).sort());
  });

  for (const key of Object.keys(LAYER1).map(Number)) {
    for (const which of ['heard', 'draft'] as const) {
      const want = layer1Info(key, which);
      if (!want) continue;
      for (const ctx of CONTEXTS[key] ?? []) {
        it(`${key === 2 ? 'A1 (ai part): ' : ''}turn ${key} (${which}, pending ${String(ctx.pending)}, coding ${String(ctx.coding)}): ${want.category}`, async () => {
          expect(await layer1(turnText(key, which), ctx)).toEqual(want);
        });
      }
    }
  }
});

describe('v0.3 cue routing (acceptance items 6-8, cue part)', () => {
  const ctx = { pending: null, coding: true };

  it('A6 (ai part): "Is that okay" after an approach is checkIdea, in both texts and under a pending question', async () => {
    for (const text of [turnText(26, 'heard'), turnText(26, 'draft'), 'does that make sense?', 'Okay so I keep a table of amounts. Does that sound right to you?']) {
      expect((await layer1(text, ctx)).category, text).toBe('checkIdea');
      expect((await layer1(text, { pending: 'complexity', coding: true })).category, text).toBe('checkIdea');
    }
    expect(checksIdea('sounds good thanks')).toBe(false);
    expect(checksIdea('is that okay if I use extra space')).toBe(false);
  });

  it('A7 (ai part): "What do you mean what I assume" is clarifyLast, never a question for answerClarification', async () => {
    for (const text of [turnText(27, 'heard'), turnText(27, 'draft'), 'sorry, what?', "I don't understand the question"]) {
      expect((await layer1(text, ctx)).category, text).toBe('clarifyLast');
      expect((await layer1(text, { pending: 'complexity', coding: true })).category, text).toBe('clarifyLast');
    }
    expect(asksWhatYouMean('what does dp of i hold')).toBe(false);
  });

  it('A8 (ai part): "…I think I finished … let me run first" is willRun: the done veto holds', async () => {
    for (const text of [turnText(30, 'heard'), turnText(30, 'draft'), "I'm done, let me run it first", "I'll test it first", "I think I'm done. Before that, let me run the examples."]) {
      const info = await layer1(text, ctx);
      expect(info.category, text).toBe('willRun');
      expect(info.also, text).not.toContain('done');
    }
    expect(willRunFirst('Let me run the examples. Both pass, and the empty string gives 0.')).toBe(false);
    // review m4: "before that" on its own, at the start, asks to run first; inside a plan it does not.
    expect(willRunFirst('Before that, let me run the tests.')).toBe(true);
    expect(willRunFirst("okay before that I'll quickly test it")).toBe(true);
    expect(willRunFirst('before that loop I will check if the amount is zero')).toBe(false);
    expect((await layer1('Before that, let me run the tests.', { pending: null, coding: true })).category).toBe('willRun');
    expect((await layer1("I think I'm done.", ctx)).category).toBe('done');
  });

  it('A7 (ai part): answerClarification drops "Good question" and the "Assume you\'d assume" echo', () => {
    const input = { question: 'what would I assume', recent: [], statement: 'Find the fewest coins.', examples: [], facts: [], avoid: [], secLeft: null };
    const echo = answerClarification.parse(JSON.stringify({ answer: "Good question. Assume you'd assume that the amount is always a non-negative integer." }), input);
    expect(echo.answer).not.toMatch(/assume you'?d assume|good question/i);
    expect(answerClarification.parse(JSON.stringify({ answer: 'Good question. Assume the amount fits in an integer.' }), { ...input, question: 'does the amount fit in an integer' }).answer).toBe('Assume the amount fits in an integer.');
    expect(answerClarification.system).not.toMatch(/"Good question\. Assume/);
  });

  it('A13 (ai part): the English meaning of the Chinese turn is a codeQuestion; the Han draft is left to the Translator path', async () => {
    expect((await layer1(turnText(36, 'heard'), { pending: null, coding: true })).category).toBe('codeQuestion');
    expect(layer1Info(36, 'draft')).toBeNull();
  });

  it('codeQuestion needs words aimed at the interviewer, not thinking aloud about a line', () => {
    for (const text of ['can you check line eleven', 'why does it crash', 'is the syntax on the 11th line okay?', 'Can you take a look at my code? Something is wrong.']) {
      expect(asksAboutCode(text), text).toBe(true);
    }
    for (const text of ['on line 5 I need to set the first value', 'my code runs slowly', 'now I write line two']) {
      expect(asksAboutCode(text), text).toBe(false);
    }
  });

  it('A10 (ai part): a filler-only turn is smallTalk with no side effect, even under a pending question', async () => {
    for (const text of ['Um ah', 'um, ah', 'uh', 'hmm', 'Ummm']) {
      expect(fillerOnly(text, FILLER_WORDS), text).toBe(true);
      expect(await layer1(text, { pending: 'failingInput', coding: true })).toEqual({ text, category: 'smallTalk', also: [], approach: null, time: null, space: null, edgeIds: [] });
    }
    expect(fillerOnly('um okay', FILLER_WORDS)).toBe(false);
  });

  it('A16 (ai part): frustration is thinking (no answer, no tick), even under a pending question', async () => {
    expect(soundsFrustrated(turnText(39, 'draft'))).toBe(true);
    expect((await layer1(turnText(39, 'heard'), { pending: 'failingInput', coding: true })).category).toBe('thinking');
  });

  it('thinking aloud with "like" / "what will" is never a question, coding or not (review M2)', async () => {
    for (const text of [
      'so dp of i is like what is the smallest number of coins that make i',
      'what will happen is dp of i becomes the min of the two',
      'so the loop goes over the coins and like what is left is i minus value',
      'it is kind of like how many ways but we want the minimum',
    ]) {
      for (const coding of [false, true]) expect((await layer1(text, { pending: null, coding })).category, `${text} (coding ${coding})`).not.toBe('question');
    }
  });
});
