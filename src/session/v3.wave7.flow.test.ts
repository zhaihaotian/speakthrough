// Wave 7, session package, M2 and m1 (lead decision 3): a reply the candidate talks into was not
// said. The verifier's scenario i (four parts, pauses of 2, 3 and 4 s) for both headphones
// settings, the 1.5 s rule for a reply that starts just before the candidate goes on, and the
// replay's R 205 "Go on.". Each test failed on the wave-7 baseline (f119f67).

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { replayEvidence } from '@/app/evidenceReplayDriver';
import { GO_ON, GO_ON_SHORT } from './policy/talkLines';
import { answers, build } from './testkit/ownerKit';
import type { Opts } from './testkit/ownerKit';
import { goTo } from './testkit/v3';

type Kit = ReturnType<typeof build>;
type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;
const GO_ONS: readonly string[] = [...GO_ON, ...GO_ON_SHORT];
const spoken = (k: Kit): Spoken[] => k.steps.map((s) => s.ev).filter((e): e is Spoken => e.kind === 'spoken');

/** An audible line that starts while the candidate's voice is on. */
function startsInsideAPart(k: Kit): string[] {
  return k.plays.filter((p) => p.audible && k.voiced.some((v) => p.from > v.from + 0.05 && p.from < v.to - 0.05)).map((p) => `${p.from.toFixed(1)} ${p.text}`);
}

const I_PARTS = [
  'so I would use dynamic programming with a table for every amount from zero up to the target',
  'the table holds the fewest coins for that amount',
  'for each amount I look at every coin that fits',
  'and I take one plus the best answer for the amount minus that coin',
];

/** The plain question that opens the unasked scenario, and the model's answer to it (wave 10). */
const ZERO_Q = 'can the amount be zero';
const ZERO_FACT = 'The amount can be zero. No coins are needed for it, so return 0.';
/** Scenario i: after "can I explain my approach" (or a plain question), four parts with the given pauses. */
async function scenarioI(o: Opts, asked: boolean, gaps: readonly number[]) {
  const k = build(o);
  await k.h.start();
  let t = await k.waitQuiet(1.5, 60);
  await k.say(t, asked ? 'can I explain my approach' : ZERO_Q);
  t = await k.waitQuiet(1.5, k.sec() + 30);
  let end = 0;
  for (let i = 0; i < I_PARTS.length; i++) {
    end = await k.say(t, I_PARTS[i] ?? '');
    t = end + (gaps[i] ?? 0);
  }
  await goTo(k.h, k.sec() + 20);
  return { k, end };
}

// Wave 10: in hybrid mode layer 1 no longer words a reaction; track S gets a model that agrees with
// layer 1 (ownerKit `echo`), so the subject (the timing of the replies) is unchanged.
describe('M2 (decision 3): scenario i, pauses of 2, 3 and 4 s', () => {
  for (const track of ['R', 'S'] as const) {
    for (const headphones of [false, true]) {
      for (const asked of [true, false]) {
        it(`${track} headphones=${headphones} ${asked ? 'after the offer' : 'unasked'}: no line inside a part, the complexity question heard in full after part 4`, async () => {
          const { k, end } = await scenarioI({ track, mode: 'hybrid', headphones, echo: true, brain: answers(ZERO_Q, ZERO_FACT) }, asked, [2, 3, 4]);
          expect(startsInsideAPart(k)).toEqual([]);
          // No line plays while the candidate starts a part either (talked into).
          const into = k.voiced.filter((v) => k.plays.some((p) => p.audible && v.from > p.from && v.from < (p.to ?? Infinity)));
          expect(into.map((v) => v.text)).toEqual([]);
          const after = spoken(k).filter((e) => e.at > end);
          // The reply waiting for part 3's quiet is dropped by part 4; the one after part 4 plays.
          const complexity = after.filter((e) => /complexity/i.test(e.line)).at(-1);
          expect(complexity?.outcome).toBe('played');
          const lines = k.h.view().lines.filter((l) => l.who === 'interviewer').map((l) => l.text);
          expect(GO_ONS).not.toContain(lines.at(-1));
          expect(k.policy().view().pending).toBe('complexity');
        }, 60000);
      }
    }
  }
});

/**
 * Two parts with a 3 s pause (joined once), then a pause of `gap` s: the reply waits for 5 s of
 * quiet, so with a 5.4 s pause it starts 0.4 s before the candidate goes on.
 */
async function talkedInto(headphones: boolean, gap: number) {
  const k = build({ track: 'R', mode: 'hybrid', headphones });
  await k.h.start();
  let t = await k.waitQuiet(1.5, 60);
  await k.say(t, 'can I explain my approach');
  t = await k.waitQuiet(1.5, k.sec() + 30);
  let end = await k.say(t, I_PARTS[0] ?? '');
  end = await k.say(end + 3, I_PARTS[2] ?? '');
  const last = await k.say(end + gap, I_PARTS[3] ?? '');
  await goTo(k.h, k.sec() + 20);
  return { k, end, last };
}

describe('M2 (decision 3): a joined explanation waits 5 s; a reply talked into within 1.5 s counts as dropped', () => {
  it('a 4.6 s pause after a joined explanation gets no line (5 s of quiet, not 3.5 s)', async () => {
    const { k, end } = await talkedInto(false, 4.6);
    expect(k.plays.filter((p) => p.from > end && p.from < end + 4.6)).toEqual([]);
  }, 60000);

  for (const headphones of [false, true]) {
    it(`headphones=${headphones}: the reply that starts 0.4 s before the candidate goes on is dropped, and the next part is read with the explanation`, async () => {
      const { k, end, last } = await talkedInto(headphones, 5.4);
      const first = spoken(k).find((e) => e.at > end + 4.9);
      expect(first?.outcome).toBe('dropped');
      const turns = k.steps.map((s) => s.ev).filter((e): e is Extract<PolicyEvent, { kind: 'turn' }> => e.kind === 'turn');
      const lastTurn = turns.at(-1);
      expect(lastTurn?.turn.text).toContain(I_PARTS[0] ?? '');
      expect(lastTurn?.turn.text).toContain(I_PARTS[3] ?? '');
      const after = spoken(k).filter((e) => e.at > last);
      expect(after.filter((e) => /complexity/i.test(e.line)).at(-1)?.outcome).toBe('played');
    }, 60000);
  }
});

/**
 * One explanation part, then the next after `gap` s: the reply waits 3.5 s, so 3.9 s talks 0.4 s into
 * it. Wave 8, decision 6: after the offer the reply waits 5 s, so the part follows a plain question
 * here (no offer), where the 3.5 s wait and the 1.5 s rule still apply.
 */
async function intoFirstReply(headphones: boolean, gap: number, first: string) {
  const k = build({ track: 'R', mode: 'hybrid', headphones });
  await k.h.start();
  let t = await k.waitQuiet(1.5, 60);
  await k.say(t, 'can the amount be zero');
  t = await k.waitQuiet(1.5, k.sec() + 30);
  const end = await k.say(t, first);
  await k.say(end + gap, I_PARTS[3] ?? '');
  await goTo(k.h, k.sec() + 20);
  return { k, end };
}

describe('M2 (decision 3): the 1.5 s rule on its own', () => {
  for (const headphones of [false, true]) {
    it(`headphones=${headphones}: a reply to an explanation talked into 0.4 s after its start is dropped, not interrupted or played`, async () => {
      const { k, end } = await intoFirstReply(headphones, 3.9, I_PARTS[0] ?? '');
      const first = spoken(k).find((e) => e.at > end + 3.4);
      expect(first?.outcome).toBe('dropped');
      const turns = k.steps.map((s) => s.ev).filter((e): e is Extract<PolicyEvent, { kind: 'turn' }> => e.kind === 'turn');
      expect(turns.at(-1)?.turn.text).toContain(I_PARTS[0] ?? '');
      expect(turns.at(-1)?.turn.text).toContain(I_PARTS[3] ?? '');
    }, 60000);
  }

  it('guard: the answer to a direct question that the candidate talks into is still "interrupted" (headphones)', async () => {
    const k = build({ track: 'R', mode: 'hybrid', headphones: true });
    await k.h.start();
    const t = await k.waitQuiet(1.5, 60);
    const end = await k.say(t, 'can the amount be zero');
    await k.say(end + 1.6, 'and what about negative values');
    await goTo(k.h, k.sec() + 10);
    expect(spoken(k).find((e) => e.at > end)?.outcome).toBe('interrupted');
  }, 60000);
});

describe('m1 (decision 3): the "Go on." for a cut-off turn', () => {
  async function cutOffThen(noise: boolean) {
    const k = build({ track: 'R', mode: 'hybrid' });
    await k.h.start();
    let t = await k.waitQuiet(1.5, 60);
    await k.say(t, 'can I explain my approach');
    t = await k.waitQuiet(1.5, k.sec() + 30);
    const end = await k.say(t, 'I would use dynamic programming with a table for every amount, first we create a table and then');
    if (noise) await k.voiceOnly(end + 5.2, 0.4, null);
    await goTo(k.h, end + 25);
    return { k, end };
  }

  it('waits 1.5 s past the close, then plays when the candidate stays quiet', async () => {
    const { k, end } = await cutOffThen(false);
    const goOn = k.plays.find((p) => GO_ONS.includes(p.text));
    expect(goOn?.from ?? 0).toBeGreaterThanOrEqual(end + 5.9);
  }, 60000);

  it('a cough after the close does not leave a stale "Go on." to play right before the real reply', async () => {
    const { k } = await cutOffThen(true);
    const texts = k.plays.map((p) => p.text);
    const i = texts.findIndex((x) => GO_ONS.includes(x));
    expect(i === -1 || !/complexity/i.test(texts[i + 1] ?? '') || (k.plays[i + 1]?.from ?? 0) - (k.plays[i]?.to ?? 0) > 2).toBe(true);
    expect(texts.some((x) => /complexity/i.test(x))).toBe(true);
  }, 60000);
});

describe('m1 (decision 3): the replay\'s R 205 "Go on."', () => {
  it('no line plays when the candidate resumes at 206.2', async () => {
    const r = await replayEvidence({ track: 'R', interviewMode: 'hybrid', until: 260 });
    const over = r.playback.filter((p) => p.audible && p.from < 206.2 && (p.to ?? Infinity) > 206.2);
    expect(over.map((p) => p.text)).toEqual([]);
    expect(r.playback.filter((p) => p.from > 201 && p.from < 206.2).map((p) => p.text)).toEqual([]);
  }, 60000);
});
