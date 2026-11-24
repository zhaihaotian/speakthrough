// Wave 7, session package, M1 (lead decision 2): set phrases at the end of a sentence. "and so on"
// and "nothing to worry about" are finished; "… and then", "…, it should be" and "basically" are
// not. The rows of the wave-6 verifier's odd2 probe run through the real controller and policy.
// Each test failed on the wave-7 baseline (f119f67).

import { describe, expect, it } from 'vitest';
import { lines, replayEvidence } from '@/app/evidenceReplayDriver';
import { cutOff } from '@/shared/cutOff';
import { endingOf } from './turnText';
import { goTo, speak } from './testkit/v3';

const FINISHED = [
  'we fill a table for every amount and take the minimum over the coins and so on',
  'we fill the table from zero up and so forth',
  'we keep the fewest coins for each amount etc',
  'we keep the fewest coins for each amount et cetera',
  'we use a table or something',
  'we use a table or something like that',
  'it takes a second or so',
  'we keep a table and stuff',
  'we keep the counts and things like that',
  'I would use dynamic programming with a table for every amount, so there is nothing to worry about',
  'there is not much to think about',
  'that is something to talk about',
  'there is a lot to think about',
  'that gives us something to work with',
];
const CUT = [
  'I would use dynamic programming with a table for every amount, first we create a table and then',
  'I would use dynamic programming with a table for every amount, it should be',
  'the answer would be',
  'the size of the table is going to be',
  'the table needs to be',
  'okay so basically',
  'we fill the table from zero up basically',
];
/** Whole-turn short answers keep their reading (the policy's wave-5 list). */
const SHORT = ['it should be', 'I think it could be', 'yes it should be'];

describe('M1 (decision 2): set phrases at the end', () => {
  it('finished set phrases are finished for the assembler and the policy', () => {
    for (const text of FINISHED) {
      expect(cutOff(text), text).toBe(false);
      expect(endingOf(text, { pending: true }), text).not.toBe('dangling');
    }
  });
  it('"and then", "should be / is going to be / needs to be" and "basically" at the end are cut off', () => {
    for (const text of CUT) {
      expect(cutOff(text), text).toBe(true);
      expect(endingOf(text, { pending: false }), text).toBe('dangling');
    }
  });
  it('guard: a short answer that is the whole turn stays finished', () => {
    for (const text of SHORT) expect(cutOff(text), text).toBe(false);
  });
});

/** The verifier's odd2 rows: the approach question is pending at 188 s, the answer starts at 192 s. */
async function odd(track: 'R' | 'S', answer: string) {
  const r = await replayEvidence({ track, until: 188, zhHold: false });
  const end = 192 + answer.split(/\s+/).length * 0.4;
  await speak(r.h, { startedAt: 192, endedAt: end, draft: answer });
  await goTo(r.h, 225);
  const line = lines(r).find((l) => l.who === 'you' && l.t >= 191);
  const closed = (r.closedAt.get(line?.id ?? '') ?? Infinity) - end;
  const said = r.playback.filter((p) => p.from > end - 0.1).map((p) => ({ at: p.from - end, text: p.text }));
  return { closed, said };
}

const ODD_DONE = [
  'I would use dynamic programming, we fill a table for every amount and take the minimum over the coins and so on',
  'I would use dynamic programming with a table for every amount, so there is nothing to worry about',
];
const ODD_OPEN = [
  'I would use dynamic programming with a table for every amount, first we create a table and then',
  'I would use dynamic programming with a table for every amount, it should be',
];

describe('M1: the odd2 rows end to end', () => {
  for (const track of ['R', 'S'] as const) {
    it(`${track}: the two finished rows close at the normal time and get the reply with no "Go on."`, async () => {
      for (const a of ODD_DONE) {
        const { closed, said } = await odd(track, a);
        expect(closed, a).toBeLessThan(2.7);
        expect(said.map((s) => s.text).filter((t) => /go on/i.test(t)), a).toEqual([]);
        expect(said[0]?.at ?? Infinity, a).toBeLessThan(4);
      }
    }, 60000);
    it(`${track}: the two unfinished rows wait for the rest`, async () => {
      for (const a of ODD_OPEN) {
        const { closed, said } = await odd(track, a);
        expect(closed, a).toBeGreaterThan(4.3);
        expect(said[0]?.at ?? Infinity, a).toBeGreaterThan(4.3);
      }
    }, 60000);
  }
});
