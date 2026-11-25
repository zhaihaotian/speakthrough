// Wave 8, session package, decision 5: a line stopped by a sound that was not speech is said again.
// With headphones a voice onset stops a line; when no recognised word (and no typed text) follows
// within 2.5 s of the stop, the line is said again from its start, once, and then only words can
// stop it. The policy hears of the line once, with its final outcome, and the "You started talking"
// note shows only when words followed and the line does not count as dropped. Every order of events
// the brief names has a test. Each test, except the opening's guard, fails on the wave-8 baseline.

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { build } from './testkit/ownerKit';
import type { Harness } from './testkit/harness';
import { goTo, setupV3 } from './testkit/v3';
import { BARGE_IN_NOTE } from './voice';

type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;
type Kit = ReturnType<typeof build>;
interface Play { text: string; from: number; to: number | null }

const PART = 'so I would use dynamic programming with a table for every amount from zero up to the target';
const PART2 = 'and I take one plus the best answer for the amount minus that coin';

const spokenOf = (events: readonly PolicyEvent[], line: string): string[] => events
  .filter((e): e is Spoken => e.kind === 'spoken' && e.line === line).map((e) => e.outcome);
const notes = (h: Harness): number => h.systemLines().filter((l) => l === BARGE_IN_NOTE).length;

/** The first play that starts at or after `t` (moving the clock 0.1 s at a time), or null by `cap`. */
async function playFrom(h: Harness, plays: readonly Play[], t: number, cap: number): Promise<Play | null> {
  let now = Math.round(h.clock.now() / 100) / 10;
  for (;;) {
    const found = plays.find((p) => p.from >= t - 0.001);
    if (found || now >= cap) return found ?? null;
    now = Math.round((now + 0.1) * 10) / 10;
    await goTo(h, now);
  }
}

/** A wordless voice (a cough) from `at` for `dur` seconds. */
async function cough(h: Harness, at: number, dur = 0.4): Promise<void> {
  await goTo(h, at);
  h.speech.voiceOn();
  await goTo(h, at + dur);
  h.speech.voiceOff();
  await h.settle();
}

/** A line plays for 0.35 s a word (at least 1 s) unless something stops it. */
function timedVoice(h: Harness): Play[] {
  const plays: Play[] = [];
  h.speaker.auto = false;
  const speakNow = h.speaker.speak.bind(h.speaker);
  let count = 0;
  h.speaker.speak = (text, opts) => {
    const p = speakNow(text, opts);
    const rec: Play = { text, from: h.clock.now() / 1000, to: null };
    plays.push(rec);
    void p.then(() => { rec.to = h.clock.now() / 1000; });
    count += 1;
    const mine = count;
    const ms = Math.max(1000, Math.round(text.split(/\s+/).length * 350));
    const handle = h.clock.setInterval(() => {
      h.clock.clearInterval(handle);
      if (count === mine && h.speaker.playing) h.speaker.finish();
    }, ms);
    return p;
  };
  return plays;
}

const full = (p: Play | null | undefined): boolean => !!p && p.to !== null && p.to - p.from >= Math.max(1, p.text.split(/\s+/).length * 0.35) - 0.05;

// ---------- (a), (b), (c) with the real policy ----------

/** (b): the answer to a direct question; (a): the reply to an explanation (unasked, 3.5 s of quiet). */
async function realLine(which: 'answer' | 'explain'): Promise<{ k: Kit; line: Play }> {
  const k = build({ track: 'R', mode: 'hybrid', headphones: true });
  await k.h.start();
  let t = await k.waitQuiet(1.5, 60);
  let end = await k.say(t, 'can the amount be zero');
  if (which === 'explain') {
    t = await k.waitQuiet(1.5, k.sec() + 30);
    end = await k.say(t, PART);
  }
  const line = await playFrom(k.h, k.plays, end, end + 12);
  if (!line) throw new Error('no reply');
  return { k, line };
}

const kitSpoken = (k: Kit, line: string): string[] => spokenOf(k.steps.map((s) => s.ev), line);

describe('decision 5: a wordless voice 0.3 s into a line, headphones on', () => {
  for (const which of ['explain', 'answer'] as const) {
    it(`(${which === 'explain' ? 'a' : 'b'}) ${which === 'explain' ? 'the reply to an explanation' : 'the answer to a direct question'} is said again in full, one 'played' event, no note`, async () => {
      const { k, line } = await realLine(which);
      await cough(k.h, line.from + 0.3);
      const stoppedAt = line.to ?? Infinity;
      expect(stoppedAt).toBeLessThan(line.from + 1);
      const again = await playFrom(k.h, k.plays, stoppedAt + 0.01, stoppedAt + 8);
      expect(again?.text).toBe(line.text);
      expect(again!.from - stoppedAt).toBeLessThanOrEqual(4);
      await goTo(k.h, again!.from + 12);
      expect(full(again)).toBe(true);
      expect(kitSpoken(k, line.text)).toEqual(['played']);
      expect(notes(k.h)).toBe(0);
    }, 60000);
  }

  it('(c) the opening is not stopped by it: heard in full once, one \'played\' event, no note', async () => {
    const k = build({ track: 'R', mode: 'hybrid', headphones: true });
    await k.h.start();
    await cough(k.h, 0.3);
    await goTo(k.h, 25);
    const opening = k.plays[0];
    expect(full(opening)).toBe(true);
    expect(k.plays.filter((p) => p.text === opening?.text)).toHaveLength(1);
    expect(kitSpoken(k, opening?.text ?? '')).toEqual(['played']);
    expect(notes(k.h)).toBe(0);
  }, 60000);

  it('a second wordless voice during the second playing does not stop it', async () => {
    const { k, line } = await realLine('answer');
    await cough(k.h, line.from + 0.3);
    const again = await playFrom(k.h, k.plays, (line.to ?? 0) + 0.01, (line.to ?? 0) + 8);
    await cough(k.h, again!.from + 0.3);
    await goTo(k.h, again!.from + 12);
    expect(full(again)).toBe(true);
    expect(k.plays.filter((p) => p.text === line.text)).toHaveLength(2);
    expect(kitSpoken(k, line.text)).toEqual(['played']);
    expect(notes(k.h)).toBe(0);
  }, 60000);
});

describe('decision 5: words after the stop, as today', () => {
  it('(b) the candidate really talks: stopped, never said again over them, "interrupted", note shown once', async () => {
    const { k, line } = await realLine('answer');
    const end = await k.say(line.from + 0.3, 'and what about negative values of the coins');
    await goTo(k.h, end + 10);
    expect(k.plays.filter((p) => p.text === line.text)).toHaveLength(1);
    expect(kitSpoken(k, line.text)).toEqual(['interrupted']);
    expect(notes(k.h)).toBe(1);
  }, 60000);

  it('(a) the candidate goes on with the explanation: "dropped", joined with it, no note (m6)', async () => {
    const { k, line } = await realLine('explain');
    const end = await k.say(line.from + 0.3, PART2);
    await goTo(k.h, end + 12);
    expect(kitSpoken(k, line.text)[0]).toBe('dropped');
    expect(k.plays.filter((p) => p.text === line.text && p.from < end)).toHaveLength(1);
    const turns = k.steps.map((s) => s.ev).filter((e): e is Extract<PolicyEvent, { kind: 'turn' }> => e.kind === 'turn');
    expect(turns.at(-1)?.turn.text).toContain(PART);
    expect(turns.at(-1)?.turn.text).toContain(PART2);
    expect(notes(k.h)).toBe(0);
  }, 60000);

  it('words that come 2.4 s after the stop: not said again, "interrupted", note shown', async () => {
    const { k, line } = await realLine('answer');
    await goTo(k.h, line.from + 0.3);
    k.h.speech.voiceOn();
    await goTo(k.h, line.from + 0.7);
    const stoppedAt = line.to ?? 0;
    await goTo(k.h, stoppedAt + 2.4);
    k.h.speech.interim('so what if');
    await goTo(k.h, stoppedAt + 3.5);
    k.h.speech.segment('so what if the amount is negative');
    k.h.speech.interim('');
    k.h.speech.voiceOff();
    await goTo(k.h, stoppedAt + 12);
    expect(k.plays.filter((p) => p.text === line.text)).toHaveLength(1);
    expect(kitSpoken(k, line.text)).toEqual(['interrupted']);
    expect(notes(k.h)).toBe(1);
  }, 60000);
});

// ---------- the other orders of events, with a scripted policy ----------

const REPLY = 'The amount can be zero, so return zero.';
const CLOSE = 'Okay, that is all the time we have. Thanks for today.';

async function scripted(reply: Parameters<Harness['policy']['onTurn']>[0]): Promise<{ h: Harness; plays: Play[]; line: Play }> {
  const h = setupV3('R', { headphones: true });
  h.policy.on('start', { move: 'opening', say: 'Hi.' });
  // Later rules win: the first turn gets `reply`, every later one "Okay.".
  h.policy.onTurn({ move: 'ack', say: 'Okay.' });
  h.policy.onTurn(reply, { once: true });
  const plays = timedVoice(h);
  await h.start();
  await goTo(h, 3);
  h.speech.voiceOn();
  h.speech.interim('can');
  await goTo(h, 5);
  h.speech.segment('can the amount be zero');
  h.speech.interim('');
  h.speech.voiceOff();
  await h.settle();
  const line = await playFrom(h, plays, 5, 15);
  if (!line) throw new Error('no reply');
  return { h, plays, line };
}

describe('decision 5: every order of events around the stopped line', () => {
  it('a new turn with words during the second playing stops it: one "interrupted" event, the note once', async () => {
    const { h, plays, line } = await scripted({ move: 'react', say: REPLY });
    await cough(h, line.from + 0.3);
    const again = await playFrom(h, plays, (line.to ?? 0) + 0.01, (line.to ?? 0) + 8);
    expect(again?.text).toBe(REPLY);
    await goTo(h, again!.from + 1.7);
    h.speech.voiceOn();
    h.speech.interim('wait what about');
    await h.settle();
    expect(h.speaker.playing).toBe(false);
    await goTo(h, again!.from + 3);
    h.speech.segment('wait what about negative amounts');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, again!.from + 12);
    expect(plays.filter((p) => p.text === REPLY)).toHaveLength(2);
    expect(spokenOf(h.policy.events, REPLY)).toEqual(['interrupted']);
    expect(notes(h)).toBe(1);
  });

  it('typed text while the stopped line waits: not said again, one "interrupted" event, the typed turn answered, no note', async () => {
    const { h, plays, line } = await scripted({ move: 'react', say: REPLY });
    await cough(h, line.from + 0.3);
    await goTo(h, (line.to ?? 0) + 1);
    h.actions.say('What if the coins are negative?');
    await goTo(h, (line.to ?? 0) + 12);
    expect(plays.filter((p) => p.text === REPLY)).toHaveLength(1);
    expect(spokenOf(h.policy.events, REPLY)).toEqual(['interrupted']);
    const kinds = h.policy.events.filter((e) => e.kind === 'spoken' || e.kind === 'turn').map((e) => e.kind);
    // The stopped line's event reaches the policy before the typed turn's.
    expect(kinds.slice(-3)).toEqual(['spoken', 'turn', 'spoken']);
    expect(h.interviewerLines().at(-1)).toBe('Okay.');
    expect(notes(h)).toBe(0);
  });

  it('the interview ends while the stopped line waits: it is not said again, and nothing is told after the end', async () => {
    const { h, plays, line } = await scripted({ move: 'react', say: REPLY });
    await cough(h, line.from + 0.3);
    await goTo(h, (line.to ?? 0) + 1);
    h.actions.end();
    h.actions.end();
    await h.settle();
    const count = h.policy.events.length;
    await goTo(h, (line.to ?? 0) + 12);
    expect(plays.filter((p) => p.text === REPLY)).toHaveLength(1);
    expect(h.view().status).not.toBe('live');
    expect(h.policy.events.slice(count).filter((e) => e.kind === 'spoken')).toEqual([]);
  });

  it('the closing line: said again in full, one "played" event, then the interview ends', async () => {
    const { h, plays, line } = await scripted({ move: 'wrapUp', say: CLOSE, effects: ['finish'] });
    expect(line.text).toBe(CLOSE);
    await cough(h, line.from + 0.3);
    expect(h.view().status).toBe('live');
    const again = await playFrom(h, plays, (line.to ?? 0) + 0.01, (line.to ?? 0) + 8);
    expect(again?.text).toBe(CLOSE);
    await goTo(h, again!.from + 12);
    expect(full(again)).toBe(true);
    expect(spokenOf(h.policy.events, CLOSE)).toEqual(['played']);
    expect(h.view().status).not.toBe('live');
    expect(notes(h)).toBe(0);
  });

  it('a line queued behind it waits for the second playing, and each line has one event, in order', async () => {
    const { h, plays, line } = await scripted({ move: 'answer', say: 'Let me check that.', effects: ['answerQuestion'] });
    await cough(h, line.from + 0.3);
    await goTo(h, (line.to ?? 0) + 15);
    const texts = plays.map((p) => p.text);
    const first = texts.indexOf('Let me check that.');
    const second = texts.lastIndexOf('Let me check that.');
    expect(second).toBeGreaterThan(first);
    const behind = plays[second + 1];
    expect(behind).toBeDefined();
    expect(behind!.from).toBeGreaterThanOrEqual(plays[second]!.to ?? Infinity);
    expect(full(plays[second])).toBe(true);
    const spoken = h.policy.events.filter((e): e is Spoken => e.kind === 'spoken').slice(-2);
    expect(spoken.map((e) => [e.line, e.outcome])).toEqual([['Let me check that.', 'played'], [behind!.text, 'played']]);
  });

  it('room voice that goes on with no words: the line waits for quiet, then is said once more', async () => {
    const { h, plays, line } = await scripted({ move: 'react', say: REPLY });
    await goTo(h, line.from + 0.3);
    h.speech.voiceOn();
    await goTo(h, line.from + 3.6);
    // Still voiced at 2.5 s after the stop: not said into the voice.
    expect(plays.filter((p) => p.text === REPLY)).toHaveLength(1);
    h.speech.voiceOff();
    const again = await playFrom(h, plays, line.from + 3.6, line.from + 10);
    expect(again?.text).toBe(REPLY);
    await goTo(h, again!.from + 10);
    expect(spokenOf(h.policy.events, REPLY)).toEqual(['played']);
  });
});
