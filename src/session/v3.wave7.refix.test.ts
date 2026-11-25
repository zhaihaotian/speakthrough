// Wave 7, session package, fixes after the independent review (session-review.md).
// M1: without headphones the speech layer hears nothing while a line plays (its VAD is gated), so
//     "talked into" is read when the gate reopens. The fake now honours the gate.
// M2: after a played "Go on.", no line starts before the candidate has had 4.5 s to go on.
// m1, m2, m3, m5: the cheap minors. Each test failed before its fix.

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { replayEvidence } from '@/app/evidenceReplayDriver';
import { cutOff } from '@/shared/cutOff';
import { decisionLine, GO_ON_QUIET_MS } from './effectsLines';
import { GO_ON, GO_ON_SHORT } from './policy/talkLines';
import { spokenText } from './spokenCode';
import { FakeSpeech } from './testkit/speech';
import { build } from './testkit/ownerKit';
import { goTo, speak } from './testkit/v3';
import type { Step } from './types';

type Kit = ReturnType<typeof build>;
type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;
const GO_ONS: readonly string[] = [...GO_ON, ...GO_ON_SHORT];
const spoken = (k: Kit): Spoken[] => k.steps.map((s) => s.ev).filter((e): e is Spoken => e.kind === 'spoken');

describe('M1: the fake speech layer gates its VAD while a line plays without headphones', () => {
  it('no voice event and no lastVoiceAt move while paused for the voice; voice going on is reported when it reopens', () => {
    let now = 1000;
    const s = new FakeSpeech();
    s.clock = () => now;
    const seen: boolean[] = [];
    s.on('voice', (v) => { seen.push(v); });
    s.pause('tts');
    now = 1500;
    s.voiceOn();
    now = 2000;
    expect(seen).toEqual([]);
    expect(s.lastVoiceAt()).toBe(0);
    s.resume('tts');
    expect(seen).toEqual([true]);
    expect(s.lastVoiceAt()).toBe(2000);
  });
});

/**
 * Explain, then a reply that ends while the candidate's voice is on or off. Wave 8, decision 6: after
 * the offer the reply waits 5 s of quiet (it was 3.5 s), so the helper looks for it until 8 s.
 */
async function afterReply(voice: (k: Kit, replyFrom: number, replyTo: number) => Promise<void>) {
  const k = build({ track: 'R', mode: 'hybrid', headphones: false });
  await k.h.start();
  let t = await k.waitQuiet(1.5, 60);
  await k.say(t, 'can I explain my approach');
  t = await k.waitQuiet(1.5, k.sec() + 30);
  const end = await k.say(t, 'so I would use dynamic programming with a table for every amount from zero up to the target');
  while (k.sec() < end + 8 && !k.plays.some((p) => p.from > end)) await goTo(k.h, k.sec() + 0.1);
  const reply = k.plays.find((p) => p.from > end);
  if (!reply) throw new Error('no reply');
  while (reply.to === null) await goTo(k.h, k.sec() + 0.1);
  await voice(k, reply.from, reply.to);
  await goTo(k.h, k.sec() + 15);
  return { k, end };
}

describe('M1: without headphones, "talked into" is read when the gate reopens', () => {
  it('guard: an answer that starts 0.6 s after the line ended does not drop the line', async () => {
    const { k, end } = await afterReply(async (kit, _from, to) => { await kit.say(to + 0.6, 'it is O of n times the number of coins'); });
    expect(spoken(k).find((e) => e.at > end)?.outcome).toBe('played');
  }, 60000);

  it('guard: a cough that ends under the line does not drop it', async () => {
    const { k, end } = await afterReply(async (kit, from) => { await kit.voiceOnly(from + 0.4, 0.3, null); });
    expect(spoken(k).find((e) => e.at > end)?.outcome).toBe('played');
  }, 60000);
});

/** The reviewer's p4 probe: a cut-off turn, its "Go on.", then `think` s before the candidate goes on. */
async function goOnThenThink(track: 'R' | 'S', think: number) {
  const r = await replayEvidence({ track, until: 188, zhHold: false });
  const text = 'I would use dynamic programming with a table for every amount, first we create a table and then';
  const end = 192 + text.split(/\s+/).length * 0.4;
  await speak(r.h, { startedAt: 192, endedAt: end, draft: text });
  let t = end;
  while (t < end + 15 && !r.playback.some((p) => p.from > end - 0.1 && p.to !== null && p.to !== undefined)) {
    t += 0.1;
    await goTo(r.h, t);
  }
  const goOn = r.playback.find((p) => p.from > end - 0.1);
  const resume = (goOn?.to ?? end) + think;
  await speak(r.h, { startedAt: resume, endedAt: resume + 3, draft: 'we try every coin and keep the smallest count' });
  await goTo(r.h, end + 30);
  return { r, end, goOn, resume };
}

describe('M2: after "Go on." the candidate gets 4.5 s to go on', () => {
  for (const track of ['R', 'S'] as const) {
    for (const think of [2.5, 3.5, 4.2]) {
      it(`${track}, ${think} s of thinking after "Go on.": no line inside the resumed part, one complexity question`, async () => {
        const { r, end, goOn, resume } = await goOnThenThink(track, think);
        expect(GO_ONS).toContain(goOn?.text);
        const after = r.playback.filter((p) => p.from > end - 0.1);
        expect(after.filter((p) => p.audible && p.from < resume + 3 && (p.to ?? Infinity) > resume).map((p) => p.text)).toEqual([]);
        expect(after.filter((p) => /complexity/i.test(p.text))).toHaveLength(1);
      }, 60000);
    }
  }
});

describe('m1: "okay / right / so, it should be" is a whole-turn short answer', () => {
  for (const t of ['Right, it should be', 'Okay, it should be', 'Yeah so it should be', 'ok it should be', 'well it should be']) {
    it(`"${t}" is finished`, () => { expect(cutOff(t)).toBe(false); });
  }
  it('guard: at the end of an explanation it is still cut off', () => {
    expect(cutOff('so we fill the table first, okay, it should be')).toBe(true);
  });
});

describe('m2: assignments read as statements', () => {
  const rows: [string, string][] = [
    ['Set amount = 0 first.', 'Set amount to 0 first.'],
    ['Let amount = 7.', 'Let amount be 7.'],
    ['If n = 10^5 and k = 3, is it fast?', 'If n is 10 to the power of 5 and k is 3, is it fast?'],
  ];
  for (const [raw, said] of rows) it(`"${raw}"`, () => { expect(spokenText(raw)).toBe(said); });
  it('guard: an input list joined by "and" stays a list', () => {
    expect(spokenText('Try coins = [3, 7] and amount = 0.')).toBe('Try coins 3 and 7 and amount 0.');
  });
});

/** A step for a spoken turn that `cutOff` reads as unfinished, answered with `say`. */
function cutOffStep(say: string): Step {
  return {
    event: { kind: 'turn', at: 10, heardAt: 10, turn: { id: 'l1', text: 'first we create a table and then', typed: false, closedBy: 'silence', info: { category: 'statement' } } },
    decision: { move: 'ack', say, unprompted: false, effects: [], words: 'bank' },
    origin: { lineId: 'l1', text: 'first we create a table and then', quietMs: 0 },
    before: { pending: null },
  } as unknown as Step;
}

describe('m3, m4: the "Go on." timing belongs to the "Go on." line, with the live dangling wait', () => {
  it('a "Go on." for a cut-off turn waits the dangling time plus 1.5 s and yields', () => {
    const line = decisionLine(cutOffStep(GO_ON_SHORT[0]), GO_ON_SHORT[0]);
    expect(line).toMatchObject({ quietMs: GO_ON_QUIET_MS, yields: true, goOn: true });
  });
  it('a real reply to a turn read as cut off is not a "Go on.": no 6 s wait, never dropped as stale', () => {
    const say = 'You can fill the table from zero up to the amount.';
    const line = decisionLine(cutOffStep(say), say);
    expect(line.goOn).toBeUndefined();
    expect(line.quietMs ?? 0).toBeLessThan(GO_ON_QUIET_MS);
  });
  it('the wait follows the live dangling time (Remote Config), not the default', () => {
    const line = decisionLine(cutOffStep(GO_ON_SHORT[0]), GO_ON_SHORT[0], 6000);
    expect(line.quietMs).toBe(7500);
  });
});
