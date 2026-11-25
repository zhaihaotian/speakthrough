// v0.3 session, wave 9 (decision 6): a long turn is heard whole. A 43 s turn is heard in two clips
// of at most routing.hearing.maxClipMs: the first goes to hearing while the candidate is still
// talking, so the close waits only for the second; the turn's text is the two texts in order; a
// clip that misses gives the draft of its own span only.

import { describe, expect, it } from 'vitest';
import { AiMissError, DEFAULT_ROUTING } from '@/contracts';
import type { PolicyEvent } from '@/contracts';
import { answered } from './testkit/fakes';
import type { Harness } from './testkit/harness';
import { goTo, setupV3 } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');

// Generic words: what the recogniser drafts before and after the pause at 34 s, and what hearing
// makes of each clip.
const BEFORE = ['first we make a table', 'of the fewest coins', 'for every amount', 'up to the target', 'starting from zero'];
const AFTER = ['then for each coin', 'we look one coin back', 'and keep the smaller count', 'and that is the plan'];
const HEARD_1 = 'First we make a table of the fewest coins for every amount up to the target, starting from zero.';
const HEARD_2 = 'Then for each coin we look one coin back and keep the smaller count, and that is the plan.';
const START = 10;
const PAUSE = 34;
const END = 53;
const HEAR_MS = 1500;

/** Resolves after `ms` on the session's own clock. */
function after(h: Harness, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const id = h.clock.setInterval(() => {
      h.clock.clearInterval(id);
      resolve();
    }, ms);
  });
}

/** The clip's range, from the fake clip's "from-to" text. */
async function rangeOf(audio: Blob): Promise<{ from: number; to: number }> {
  const [from = 0, to = 0] = (await audio.text()).split('-').map(Number);
  return { from, to };
}

/**
 * One 43 s turn: voice from 10 s to 53 s with one half-second pause at 34 s, a recogniser segment
 * every few seconds. Returns when the close's pipeline has run.
 */
async function speakLong(h: Harness, pause = true): Promise<void> {
  await goTo(h, START);
  h.speech.voiceOn();
  h.speech.interim('first');
  const beforeAt = [14, 19, 24, 29, 33.5];
  for (const [i, words] of BEFORE.entries()) {
    await goTo(h, beforeAt[i] ?? PAUSE);
    h.speech.segment(words);
  }
  await goTo(h, PAUSE);
  if (pause) h.speech.voiceOff();
  await goTo(h, PAUSE + 0.5);
  if (pause) h.speech.voiceOn();
  const afterAt = [38, 43, 48, END];
  for (const [i, words] of AFTER.entries()) {
    await goTo(h, afterAt[i] ?? END);
    if (i < AFTER.length - 1) h.speech.segment(words);
  }
  h.speech.segment(AFTER[AFTER.length - 1] ?? '');
  h.speech.interim('');
  h.speech.voiceOff();
  await h.settle();
  // It closes after the silence its ending asks for; the pipeline then runs.
  for (let t = END + 0.1; t < END + 8 && turnsOf(h.policy.events).length === 0; t += 0.1) await goTo(h, t);
}

function hearingSession(firstMisses: boolean) {
  const h = setupV3('S');
  h.policy.briefPatch = {};
  const calls: { atMs: number; from: number; to: number; doneMs?: number }[] = [];
  h.ai.on('hearTurn', async (input) => {
    const { from, to } = await rangeOf(input.audio);
    const call: { atMs: number; from: number; to: number; doneMs?: number } = { atMs: h.clock.now(), from, to };
    calls.push(call);
    await after(h, HEAR_MS);
    call.doneMs = h.clock.now();
    const first = from < PAUSE * 1000;
    if (first && firstMisses) throw new AiMissError('hearTurn', 'device', 'timeout', 'deadline');
    return answered({ text: first ? HEARD_1 : HEARD_2, lang: 'en', original: null }, { source: 'on_device', latencyMs: HEAR_MS });
  });
  return { h, calls };
}

describe('wave 9, decision 6: a 43 s turn is heard in two clips', () => {
  const { maxClipMs, padMs } = DEFAULT_ROUTING.hearing;

  it('two clips of at most maxClipMs, the first cut at the pause and heard while the candidate still talks; the text is both, in order', async () => {
    const { h, calls } = hearingSession(false);
    await h.start();
    await speakLong(h);
    const turn = turnsOf(h.policy.events)[0];
    expect(turn?.turn.text).toBe(`${HEARD_1} ${HEARD_2}`);
    const turnCalls = calls.filter((c) => c.from >= START * 1000 - padMs);
    expect(turnCalls).toHaveLength(2);
    const [one, two] = turnCalls;
    // Consecutive, no overlap and no gap, each at most maxClipMs; the first ends in the pause.
    expect(one?.from).toBe(START * 1000 - padMs);
    expect(one?.to).toBeGreaterThan(PAUSE * 1000);
    expect(one?.to).toBeLessThanOrEqual(PAUSE * 1000 + padMs);
    expect(two?.from).toBe(one?.to);
    expect(two?.to).toBe(END * 1000 + padMs);
    for (const c of turnCalls) expect(c.to - c.from).toBeLessThanOrEqual(maxClipMs);
    // The first clip was heard (and done) long before the turn ended.
    expect(one?.atMs).toBeLessThan(END * 1000 - 10_000);
    expect(one?.doneMs).toBeLessThan(END * 1000);
    // The close waited only for the second clip: the turn reached the policy as soon as it was heard.
    expect(turn?.at).toBeLessThanOrEqual((two?.doneMs ?? 0) / 1000 + 0.2);
    expect(h.view().lines.find((l) => l.who === 'you')).toMatchObject({ stage: 'heard', text: `${HEARD_1} ${HEARD_2}` });
  });

  it('without a pause the first clip is cut where the next poll would take it past maxClipMs, padding included', async () => {
    const { h, calls } = hearingSession(false);
    await h.start();
    await speakLong(h, false);
    const turnCalls = calls.filter((c) => c.from >= START * 1000 - padMs);
    expect(turnCalls).toHaveLength(2);
    const [one, two] = turnCalls;
    expect(one?.to).toBeGreaterThan(START * 1000 + maxClipMs - 2 * padMs - 300);
    expect(two?.from).toBe(one?.to);
    for (const c of turnCalls) expect(c.to - c.from).toBeLessThanOrEqual(maxClipMs);
    expect(turnsOf(h.policy.events)[0]?.turn.text).toBe(`${HEARD_1} ${HEARD_2}`);
  });

  it('the first clip misses: its span is the draft, the second clip keeps what hearing heard', async () => {
    const { h } = hearingSession(true);
    await h.start();
    await speakLong(h);
    const turn = turnsOf(h.policy.events)[0];
    expect(turn?.turn.text).toBe(`${BEFORE.join(' ')} ${HEARD_2}`);
  });
});
