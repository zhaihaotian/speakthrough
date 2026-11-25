// Wave 8, session package, decision 6 (wave-7 verify M6): longer pauses get a longer wait. The reply
// to an explanation waits 5 s of quiet when the explanation follows the offer ("Sure, go ahead.") or
// when a pause of 2.5 s or more was seen inside it; after a join it waits the longest pause seen so
// far plus 1 s (5 s to 6.5 s). The verifier's scenario i with pauses of 4, 5 and 6 s, both headphones
// settings, after the offer (the M6 transcript). The scenario tests fail on the wave-8 baseline. An
// explanation with no offer and no long pause keeps the 3.5 s wait (the decision's own scope).

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { build } from './testkit/ownerKit';
import type { Opts } from './testkit/ownerKit';
import { goTo } from './testkit/v3';
import { BARGE_IN_NOTE } from './voice';

type Kit = ReturnType<typeof build>;

const I_PARTS = [
  'so I would use dynamic programming with a table for every amount from zero up to the target',
  'the table holds the fewest coins for that amount',
  'for each amount I look at every coin that fits',
  'and I take one plus the best answer for the amount minus that coin',
];

/** An audible line that starts while the candidate's voice is on. */
function startsInsideAPart(k: Kit): string[] {
  return k.plays.filter((p) => p.audible && k.voiced.some((v) => p.from > v.from - 0.05 && p.from < v.to - 0.05)).map((p) => `${p.from.toFixed(1)} ${p.text}`);
}

/** A part that starts while an audible line plays (the candidate talks into it). */
function partsIntoALine(k: Kit): string[] {
  return k.voiced.filter((v) => k.plays.some((p) => p.audible && v.from >= p.from && v.from < (p.to ?? Infinity))).map((v) => v.text);
}

const fullPlay = (p: Kit['plays'][number]): boolean => p.to !== null && p.to - p.from >= Math.max(1, p.text.split(/\s+/).length * 0.35) - 0.05;

/** A line starts once the wait has passed: the outbox looks every 0.1 s. */
function expectAt(from: number | undefined, at: number): void {
  expect(from).toBeGreaterThan(at - 0.01);
  expect(from).toBeLessThanOrEqual(at + 0.15);
}

async function scenarioI(o: Opts, asked: boolean, gaps: readonly number[]) {
  const k = build(o);
  await k.h.start();
  let t = await k.waitQuiet(1.5, 60);
  await k.say(t, asked ? 'can I explain my approach' : 'can the amount be zero');
  t = await k.waitQuiet(1.5, k.sec() + 30);
  let end = 0;
  for (let i = 0; i < I_PARTS.length; i++) {
    end = await k.say(t, I_PARTS[i] ?? '');
    t = end + (gaps[i] ?? 0);
  }
  await goTo(k.h, k.sec() + 20);
  return { k, end };
}

function complexityHeardOnce(k: Kit, end: number): void {
  const full = k.plays.filter((p) => /complexity/i.test(p.text) && fullPlay(p));
  expect(full).toHaveLength(1);
  expect(full[0]!.from).toBeGreaterThan(end);
  expect(full[0]!.from - end).toBeLessThanOrEqual(8);
  expect(k.policy().view().pending).toBe('complexity');
}

// Wave 10: in hybrid mode layer 1 no longer words a reaction; track S gets a model that agrees with
// layer 1 (ownerKit `echo`), so the subject (the timing of the replies) is unchanged.
describe('decision 6: scenario i with pauses of 4, 5 and 6 s', () => {
  for (const track of ['R', 'S'] as const) {
    for (const headphones of [false, true]) {
      it(`${track} headphones=${headphones}, after the offer: no line in or into a part, the complexity question heard once in full within 8 s`, async () => {
        const { k, end } = await scenarioI({ track, mode: 'hybrid', headphones, echo: true }, true, [4, 5, 6]);
        expect(startsInsideAPart(k)).toEqual([]);
        expect(partsIntoALine(k)).toEqual([]);
        expect(k.plays.filter((p) => /complexity/i.test(p.text))).toHaveLength(1);
        complexityHeardOnce(k, end);
        expect(k.h.systemLines()).not.toContain(BARGE_IN_NOTE);
      }, 60000);

    }
  }

  it('private mode, after the offer: the same', async () => {
    const { k, end } = await scenarioI({ track: 'R', mode: 'private' }, true, [4, 5, 6]);
    expect(startsInsideAPart(k)).toEqual([]);
    expect(partsIntoALine(k)).toEqual([]);
    complexityHeardOnce(k, end);
  }, 60000);
});

describe('decision 6: the waits themselves', () => {
  it('after the offer, a 4.6 s pause after the first part gets no line (5 s, not 3.5 s)', async () => {
    const k = build({ track: 'R', mode: 'hybrid' });
    await k.h.start();
    let t = await k.waitQuiet(1.5, 60);
    await k.say(t, 'can I explain my approach');
    t = await k.waitQuiet(1.5, k.sec() + 30);
    const end = await k.say(t, I_PARTS[0] ?? '');
    await k.say(end + 4.6, I_PARTS[3] ?? '');
    await goTo(k.h, k.sec() + 15);
    expect(k.plays.filter((p) => p.from > end && p.from < end + 4.6)).toEqual([]);
  }, 60000);

  it('unasked, no long pause: the first reply still comes 3.5 s after the part', async () => {
    const k = build({ track: 'R', mode: 'hybrid' });
    await k.h.start();
    let t = await k.waitQuiet(1.5, 60);
    await k.say(t, 'can the amount be zero');
    t = await k.waitQuiet(1.5, k.sec() + 30);
    const end = await k.say(t, I_PARTS[0] ?? '');
    await goTo(k.h, end + 10);
    const first = k.plays.find((p) => p.from > end);
    expectAt(first?.from, end + 3.5);
  }, 60000);

  it('a cut-off part with a 3 s pause inside the turn: its reply waits 5 s', async () => {
    const k = build({ track: 'R', mode: 'hybrid' });
    await k.h.start();
    let t = await k.waitQuiet(1.5, 60);
    await k.say(t, 'can the amount be zero');
    t = await k.waitQuiet(1.5, k.sec() + 30);
    const mid = await k.say(t, 'so I would use dynamic programming with a table and then');
    const end = await k.say(mid + 3, 'for each amount I take one plus the best answer for the amount minus that coin');
    await goTo(k.h, end + 10);
    const first = k.plays.find((p) => p.from > end);
    expect(first?.from).toBeGreaterThanOrEqual(end + 4.95);
  }, 60000);

  it('after joins, the wait is the longest pause plus 1 s, at most 6.5 s', async () => {
    const { k, end } = await scenarioI({ track: 'R', mode: 'hybrid' }, true, [4, 5, 6]);
    const first = k.plays.find((p) => p.from > end);
    expectAt(first?.from, end + 6.5);
  }, 60000);
});

describe('decision 6: the 2/3/4 s script stays as it is', () => {
  it('the complexity question 5 s after part 4, heard in full, nothing before it after the offer', async () => {
    const { k, end } = await scenarioI({ track: 'R', mode: 'hybrid' }, true, [2, 3, 4]);
    const spoken = k.steps.map((s) => s.ev).filter((e): e is Extract<PolicyEvent, { kind: 'spoken' }> => e.kind === 'spoken' && e.at > end);
    expect(spoken.at(-1)?.outcome).toBe('played');
    const first = k.plays.find((p) => p.from > end);
    expectAt(first?.from, end + 5);
    expect(startsInsideAPart(k)).toEqual([]);
  }, 60000);
});
