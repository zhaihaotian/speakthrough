// Wave 6, conversation package, the session side: one cut-off rule for the turn-end silence
// (decision 1, M1), turns read on their own (m1), and replies to explanations that wait for real
// quiet (decision 4, M6).

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { cutOff } from '@/shared/cutOff';
import { endingOf } from './turnText';
import { candidateLines, fakeAct, goTo, setupV3, speak } from './testkit/v3';
import type { V3Harness as Harness } from './testkit/v3';
import { spokenText } from './spokenCode';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (h: Harness): TurnEvent[] => h.policy.events.filter((e): e is TurnEvent => e.kind === 'turn');
const playedAt = (h: Harness): { at: number; line: string }[] => h.policy.events
  .filter((e): e is Extract<PolicyEvent, { kind: 'spoken' }> => e.kind === 'spoken' && e.outcome === 'played')
  .map((e) => ({ at: e.at, line: e.line }));

/** Speaks `text` from `at`, 0.4 s per word; returns when the voice ended. */
async function say(h: Harness, at: number, text: string): Promise<number> {
  const end = at + Math.max(0.6, text.split(/\s+/).length * 0.4);
  await speak(h, { startedAt: at, endedAt: end, text });
  return end;
}

const FINISHED = [
  "I would use dynamic programming with a table of size amount plus one, that's what I'm going with",
  "I would use dynamic programming with a table of size amount plus one, that's the one I'd go for",
  "I would use dynamic programming with a table of size amount plus one, that's what we are looking for",
  "I would use dynamic programming with a table of size amount plus one, I think it's fine as it is",
];
const CUT = ['so the idea is that we keep a table where', 'we take the minimum when', 'okay so we start by', 'I would go with'];

describe('M1 / decision 1: the cut-off rule sets the turn-end silence', () => {
  it('M1: the wave-5 odd endings are finished; "where" and "when" are cut off and wait the longer silence', () => {
    for (const text of FINISHED) {
      expect(cutOff(text), text).toBe(false);
      expect(endingOf(text), text).not.toBe('dangling');
    }
    for (const text of CUT) {
      expect(cutOff(text), text).toBe(true);
      expect(endingOf(text), text).toBe('dangling');
    }
  });

  it('M1: "…that\'s what I\'m going with" and "…fine as it is" close 2.5 s after the last word, not 4.5 s', async () => {
    for (const text of [FINISHED[0] ?? '', FINISHED[3] ?? '']) {
      const h = setupV3();
      h.policy.onTurn({ move: 'ack', say: 'Okay.' });
      await h.start();
      const end = await say(h, 2, text);
      await goTo(h, end + 6);
      const turn = turnsOf(h)[0];
      expect(turn?.turn.text).toBe(text);
      expect((turn?.at ?? 99) - end).toBeLessThan(2.7);
    }
  });
});

describe('m1: what a turn means is the model\'s to read, never joined by its words', () => {
  it('m1: "…a table where" then "for each amount …" 1 s after the close: two turns; the model has the first one in its transcript', async () => {
    const h = setupV3();
    h.policy.onTurn({ move: 'silent' });
    await h.start();
    const end = await say(h, 2, 'so the idea is that we keep a table where');
    await goTo(h, end + 4.6);
    expect(turnsOf(h)).toHaveLength(1);
    await say(h, end + 5.6, 'for each amount we keep the fewest coins');
    await goTo(h, end + 15);
    expect(turnsOf(h).map((e) => e.turn.text)).toEqual(['so the idea is that we keep a table where', 'for each amount we keep the fewest coins']);
    const second = h.ai.callsOf('interviewerAct').at(-1)?.input;
    expect(second?.turn).toBe('for each amount we keep the fewest coins');
    expect(second?.transcript.map((t) => t.text)).toContain('so the idea is that we keep a table where');
  });

  it('m1: a continuation after more than 5 s, or after a finished turn, is a turn of its own', async () => {
    const h = setupV3();
    h.policy.onTurn({ move: 'silent' });
    await h.start();
    let end = await say(h, 2, 'so the idea is that we keep a table where');
    end = await say(h, end + 4.5 + 6, 'for each amount we keep the fewest coins');
    await say(h, end + 3, 'and then we return the last entry');
    await goTo(h, end + 15);
    expect(turnsOf(h).map((e) => e.turn.text)).toEqual([
      'so the idea is that we keep a table where', 'for each amount we keep the fewest coins', 'and then we return the last entry',
    ]);
  });
});

const B_NATURAL = [
  'so the idea is that we keep a table of the fewest coins for each amount',
  'and for every amount we look at each coin',
  'and take one plus the best answer for the amount minus that coin',
];

describe('M6 / decision 4: a reply to a turn the model says expected none waits for 3.5 s of quiet', () => {
  it('M6 (b2-natural): two 3 s pauses inside an explanation get no line; one reply after the third part, to all of it', async () => {
    const h = setupV3();
    fakeAct(h, () => ({ addressed: false }));
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    h.policy.onTurn((e) => ({ move: 'react', say: `Reply to ${e.turn.text.split(/\s+/).length} words.` }));
    await h.start();
    let t = 2;
    const ends: number[] = [];
    for (const part of B_NATURAL) {
      const end = await say(h, t, part);
      ends.push(end);
      t = end + 3;
    }
    await goTo(h, t + 15);
    const lines = playedAt(h).filter((p) => p.line !== 'Hi.');
    const lastEnd = ends[2] ?? 0;
    expect(lines.every((p) => p.at > lastEnd)).toBe(true);
    const words = B_NATURAL.join(' ').split(/\s+/).length;
    expect(h.interviewerLines()).toEqual(['Hi.', `Reply to ${words} words.`]);
    // The transcript keeps the three parts as the candidate said them.
    expect(candidateLines(h).map((l) => l.text)).toEqual(B_NATURAL);
  });

  it('decision 4: the reply to an explanation starts no earlier than 3.5 s after the last voice', async () => {
    const h = setupV3();
    fakeAct(h, () => ({ addressed: false }));
    h.speaker.auto = false;
    h.policy.on('start', { move: 'opening', say: 'Hi.', effects: [] });
    h.policy.onTurn({ move: 'react', say: 'That makes sense.' });
    await h.start();
    h.speaker.finish();
    const end = await say(h, 2, B_NATURAL[0] ?? '');
    await goTo(h, end + 3.3);
    expect(h.speaker.texts()).toEqual(['Hi.']);
    await goTo(h, end + 3.7);
    expect(h.speaker.texts()).toEqual(['Hi.', 'That makes sense.']);
  });

  it('decision 4: a turn the model says expects a reply keeps the quick reply', async () => {
    const h = setupV3();
    fakeAct(h, () => ({ addressed: true }));
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    const end = await say(h, 2, 'bottom up');
    await goTo(h, end + 3);
    expect(h.interviewerLines()).toContain('Okay.');
    const at = playedAt(h).find((p) => p.line === 'Okay.')?.at ?? 99;
    expect(at - end).toBeLessThan(3);
  });

  it('decision 4: typed text is answered at once, however long', async () => {
    const h = setupV3();
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 2);
    h.actions.say(B_NATURAL[0] ?? '');
    await h.settle();
    expect(h.interviewerLines()).toContain('Okay.');
  });
});

describe('m5 / session-review m2, m3: spoken-code leftovers', () => {
  it.each([
    ['Line 5 is `return []`.', 'Line 5 says return an empty list.'],
    ['Is `if (a + b) > c:` right?', 'Is if the sum of a and b is greater than c right?'],
    ['So `x in [1, 2]` holds.', 'So x in a list of 1, 2 holds.'],
    ['Line 3 is `while (lo < hi):`.', 'Line 3 says while lo is less than hi.'],
    ['Line 8 is `print(f"{x}")`.', 'Line 8 is print of x.'],
    ['Line 9 is `print(f"sum is {a + b}")`.', 'Line 9 is print of sum is a plus b.'],
    ['Try s = "abc", t = "" there.', 'Try s abc, t an empty string there.'],
    ['Line 2 is `t = ""`.', 'Line 2 sets t to an empty string.'],
    // Wave 7 (m3) retired the reading without a verb: see v3.wave7.spoken.test.ts.
    ['If n = 10^5, is O(n^2) fast enough?', 'If n is 10 to the power of 5, is O of n squared fast enough?'],
    ['It runs in O(amount * len(coins)) time.', 'It runs in O of amount times the length of coins time.'],
  ])('%s', (line, spoken) => {
    expect(spokenText(line)).toBe(spoken);
  });
});
