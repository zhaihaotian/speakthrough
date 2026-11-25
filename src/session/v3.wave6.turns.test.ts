// Wave 6, conversation package, the session side: one cut-off rule for the assembler (decision 1,
// M1, m1), a continuation read with the part before it, replies to explanations that wait for real
// quiet (decision 4, M6) and the voice onset that stops a line with headphones. Each test fails on
// the wave-6 baseline (85cfbae).

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { cutOff } from '@/shared/cutOff';
import { endingOf } from './turnText';
import { answered } from './testkit/fakes';
import { candidateLines, goTo, setupV3, speak } from './testkit/v3';
import type { Harness } from './testkit/harness';
import { sayAgain } from './effectsText';
import { spokenText } from './spokenCode';
import { BARGE_IN_NOTE } from './voice';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (h: Harness): TurnEvent[] => h.policy.events.filter((e): e is TurnEvent => e.kind === 'turn');
const playedAt = (h: Harness): { at: number; line: string }[] => h.policy.events
  .filter((e): e is Extract<PolicyEvent, { kind: 'spoken' }> => e.kind === 'spoken' && e.outcome === 'played')
  .map((e) => ({ at: e.at, line: e.line }));

/** Speaks `text` from `at`, 0.4 s per word; returns when the voice ended. */
async function say(h: Harness, at: number, text: string): Promise<number> {
  const end = at + Math.max(0.6, text.split(/\s+/).length * 0.4);
  await speak(h, { startedAt: at, endedAt: end, draft: text });
  return end;
}

const FINISHED = [
  "I would use dynamic programming with a table of size amount plus one, that's what I'm going with",
  "I would use dynamic programming with a table of size amount plus one, that's the one I'd go for",
  "I would use dynamic programming with a table of size amount plus one, that's what we are looking for",
  "I would use dynamic programming with a table of size amount plus one, I think it's fine as it is",
];
const CUT = ['so the idea is that we keep a table where', 'we take the minimum when', 'okay so we start by', 'I would go with'];

describe('M1 / decision 1: the assembler and the policy share one cut-off rule', () => {
  it('M1: the wave-5 odd endings are finished for both; "where" and "when" are cut off for both', () => {
    for (const text of FINISHED) {
      expect(cutOff(text), text).toBe(false);
      expect(endingOf(text, { pending: false }), text).not.toBe('dangling');
    }
    for (const text of CUT) {
      expect(cutOff(text), text).toBe(true);
      expect(endingOf(text, { pending: false }), text).toBe('dangling');
    }
  });

  it('M1: "…that\'s what I\'m going with" and "…fine as it is" close 2.5 s after the last word, not 4.5 s', async () => {
    for (const text of [FINISHED[0] ?? '', FINISHED[3] ?? '']) {
      const h = setupV3('R');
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

describe('m1 / decision 1: a continuation within 5 s is read with the cut-off part before it', () => {
  it('m1: "…a table where" then "for each amount …" 1 s after the close: the policy reads one text; the transcript keeps two lines', async () => {
    const h = setupV3('R');
    h.policy.onTurn({ move: 'silent' });
    await h.start();
    const end = await say(h, 2, 'so the idea is that we keep a table where');
    await goTo(h, end + 4.6);
    expect(turnsOf(h)).toHaveLength(1);
    await say(h, end + 5.6, 'for each amount we keep the fewest coins');
    await goTo(h, end + 15);
    const turns = turnsOf(h).map((e) => e.turn.text);
    expect(turns).toEqual([
      'so the idea is that we keep a table where',
      'so the idea is that we keep a table where for each amount we keep the fewest coins',
    ]);
    expect(candidateLines(h).map((l) => l.text)).toEqual([
      'so the idea is that we keep a table where', 'for each amount we keep the fewest coins',
    ]);
  });

  it('m1: a continuation after more than 5 s, or after a finished turn, is a turn of its own', async () => {
    const h = setupV3('R');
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

describe('M6 / decision 4: a reply to an explanation waits for 3.5 s of quiet', () => {
  it('M6 (b2-natural): two 3 s pauses inside an explanation get no line; one reply after the third part, to all of it', async () => {
    const h = setupV3('R');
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
    const h = setupV3('R');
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

  it('decision 4: direct questions and short answers keep the quick reply', async () => {
    const h = setupV3('R');
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    const end = await say(h, 2, 'bottom up');
    await goTo(h, end + 3);
    expect(h.interviewerLines()).toContain('Okay.');
    const at = playedAt(h).find((p) => p.line === 'Okay.')?.at ?? 99;
    expect(at - end).toBeLessThan(3);
  });

  it('decision 4: typed text is answered at once, however long', async () => {
    const h = setupV3('R');
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 2);
    h.actions.say(B_NATURAL[0] ?? '');
    await h.settle();
    expect(h.interviewerLines()).toContain('Okay.');
  });
});

describe('decision 4: with headphones, voice at the start of a line stops it', () => {
  /** A reply plays from about 2.5 s after "yes" (a finished short turn); returns when it started. */
  async function replying(): Promise<{ h: Harness; startAt: number }> {
    const h = setupV3('R', { headphones: true });
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    h.policy.onTurn({ move: 'react', say: 'That makes sense. What would the time and space complexity be?' });
    await h.start();
    h.speaker.auto = false;
    h.speaker.finish();
    const end = await say(h, 2, 'yes');
    await goTo(h, end + 2.6);
    expect(h.speaker.playing).toBe(true);
    return { h, startAt: end + 2.6 };
  }

  it('decision 4: 300 ms of voice within 1.5 s of the start stops the line, before any word', async () => {
    const { h, startAt } = await replying();
    const stops = h.speaker.stops;
    await goTo(h, startAt + 0.5);
    h.speech.voiceOn();
    await goTo(h, startAt + 0.9);
    expect(h.speaker.stops).toBe(stops + 1);
    // Wave 8, decision 5: the note waits for words (a cough gets the line said again instead).
    expect(h.systemLines()).not.toContain(BARGE_IN_NOTE);
    h.speech.interim('so the');
    await goTo(h, startAt + 1.1);
    expect(h.systemLines()).toContain(BARGE_IN_NOTE);
    h.speech.voiceOff();
  });

  it('decision 4: a click (voice under 300 ms) or voice after 1.5 s does not', async () => {
    const { h, startAt } = await replying();
    const stops = h.speaker.stops;
    h.speech.voiceOn();
    await goTo(h, startAt + 0.1);
    h.speech.voiceOff();
    await goTo(h, startAt + 0.6);
    expect(h.speaker.stops).toBe(stops);
    await goTo(h, startAt + 1.7);
    h.speech.voiceOn();
    await goTo(h, startAt + 2.3);
    expect(h.speaker.stops).toBe(stops);
    expect(h.speaker.playing).toBe(true);
    h.speech.voiceOff();
  });
});

describe('M5 / decision 3: a wordless short answer to a question with nothing pending is heard', () => {
  it('M5 (d2 wordless): the brain\'s "top down or bottom up?" leaves nothing pending; 0.6 s of voice with no word is heard and answered', async () => {
    const h = setupV3('S');
    h.ai.on('hearTurn', () => answered({ text: 'bottom up', lang: 'en', original: null }, { source: 'on_device', latencyMs: 300 }));
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    let n = 0;
    h.policy.onTurn(() => {
      n += 1;
      return n === 1 ? { move: 'answer', say: 'Would you go top down or bottom up?' } : { move: 'ack', say: 'Okay, bottom up.' };
    });
    await h.start();
    await say(h, 2, 'which way should I fill the table');
    await goTo(h, 8);
    expect(h.policy.view().pending).toBeNull();
    h.speech.voiceOn();
    await goTo(h, 8.6);
    h.speech.voiceOff();
    await goTo(h, 14);
    expect(turnsOf(h).map((e) => e.turn.text)).toEqual(['which way should I fill the table', 'bottom up']);
    expect(h.interviewerLines()).toContain('Okay, bottom up.');
  });

  it('M5: with no question asked, the same voice is still dropped without a model call', async () => {
    const h = setupV3('S');
    let heard = 0;
    h.ai.on('hearTurn', () => { heard += 1; return answered({ text: 'bottom up', lang: 'en', original: null }, { source: 'on_device', latencyMs: 300 }); });
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await say(h, 2, 'I will use a table for this');
    await goTo(h, 10);
    heard = 0;
    h.speech.voiceOn();
    await goTo(h, 10.6);
    h.speech.voiceOff();
    await goTo(h, 16);
    expect(heard).toBe(0);
    expect(turnsOf(h)).toHaveLength(1);
  });
});

describe('decision 5: the deflection line is never prefixed with "Sure."', () => {
  it('decision 5: the same deflection twice: the second starts with a neutral lead-in, never "Sure." or another yes', async () => {
    const h = setupV3('R');
    h.ai.on('answerClarification', () => answered({ answer: "I'd take the simplest reading. What would you assume?" }, { source: 'rule' }));
    h.policy.onTurn({ move: 'answer', effects: ['answerQuestion'] });
    await h.start();
    await goTo(h, 2);
    h.actions.say('What is the largest amount?');
    await goTo(h, 6);
    h.actions.say('can the coins be zero');
    await goTo(h, 10);
    const lines = h.interviewerLines().filter((l) => l.includes('simplest reading'));
    expect(lines).toHaveLength(2);
    expect(lines[1]).not.toBe(lines[0]);
    expect(lines[1]).not.toMatch(/^(?:Sure|Of course|Yes|Right)\b/);
  });

  it('decision 5: sayAgain gives neutral lead-ins only, and never the same line twice', () => {
    const said: string[] = [];
    for (let i = 0; i < 5; i += 1) said.push(sayAgain('What would you assume?', said, true));
    expect(new Set(said).size).toBe(said.length);
    for (const line of said) expect(line).not.toMatch(/\b(?:Sure|Of course|Yes|Right)\b/);
  });
});

describe('session-review m1: a late first result with several words keeps the start of the answer', () => {
  it('m1: voice from 10 s, a six-word first interim at 12.9 s: the clip starts by 10.4 s and the draft stands whole', async () => {
    const h = setupV3('S');
    h.policy.state = { ...h.policy.state, pending: 'approach' };
    h.ai.on('hearTurn', () => answered({ text: 'a table of size amount plus one', lang: 'en', original: null }, { source: 'on_device' }));
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 12.9);
    h.speech.interim('so I would use a table');
    await goTo(h, 14);
    h.speech.segment('so I would use a table of size amount plus one');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, 22);
    const clip = h.speech.clips[h.speech.clips.length - 1];
    expect(clip?.from ?? 99_999).toBeLessThanOrEqual(10_400);
    expect(turnsOf(h)[0]?.turn.startedAt ?? 99).toBeLessThanOrEqual(10.4);
  });

  it('m1: a one-word first interim after long wordless voice still starts the turn at that word', async () => {
    const h = setupV3('S');
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 13.5);
    h.speech.interim('so');
    await goTo(h, 15);
    h.speech.segment('so I would use a table');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, 22);
    expect(turnsOf(h)[0]?.turn.startedAt ?? 0).toBeGreaterThan(12.5);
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
