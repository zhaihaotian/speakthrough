// v0.3 session, wave 4 (flow package): Gemini Nano does not word replies unless
// routing.deviceBrain is on (decision 1), the reply to a turn goes before an unprompted line and
// nothing starts after the closing line (N-m1, N-m2), and typed text after a spoken turn is a turn
// of its own that does not wait for a brain call the spoken turn no longer needs (decision 4).

import { describe, expect, it } from 'vitest';
import { AiMissError } from '@/contracts';
import type { BrainVerdict, PolicyEvent } from '@/contracts';
import { scriptedBrainTurn } from './fixtures/evidenceCoinChange';
import { answered, defer } from './testkit/fakes';
import { goTo, setupV3, speak } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const FIVE = 'Five minutes left.';

function verdict(heard: string): BrainVerdict {
  const scripted = scriptedBrainTurn(2);
  if (!scripted) throw new Error('the fixture has no scripted brain turn for segment 2');
  return { ...scripted.verdict, heard, say: 'There are at most twelve coin values.' };
}

describe('decision 1: the device brain is off by default (routing.deviceBrain false)', () => {
  function brainSession(mode: 'hybrid' | 'private') {
    const h = setupV3('R', { interviewMode: mode });
    h.policy.briefPatch = { callBrain: true, mustReply: true };
    return h;
  }

  async function oneTurn(h: ReturnType<typeof brainSession>, at: number, words: string): Promise<TurnEvent | undefined> {
    await speak(h, { startedAt: at, endedAt: at + 1, draft: words });
    await goTo(h, at + 6);
    return turnsOf(h.policy.events).at(-1);
  }

  it('private mode: no brain call at all; the engine is "rules" from the start, with no banner, privacy row or meter entry', async () => {
    const h = brainSession('private');
    h.ai.on('interviewerTurn', (input) => answered(verdict(input.turn.heard), { source: 'on_device' }));
    await h.start();
    expect(h.view().interviewer).toMatchObject({ mode: 'private', engine: 'rules', lastSwitch: null });
    // The on-device model is still prepared at Start: it hears the turns.
    expect(h.ai.prepared).toHaveLength(1);
    const t1 = await oneTurn(h, 10, 'Is that okay');
    const t2 = await oneTurn(h, 20, 'What do you mean');
    expect(t1?.brain).toBeNull();
    expect(t2?.brain).toBeNull();
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(0);
    expect(h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: null, thinking: false });
    expect(h.view().privacyLog.some((e) => e.what === 'Interviewer turn')).toBe(false);
    expect(h.meter.records.some((r) => r.task === 'interviewerTurn')).toBe(false);
  });

  it('hybrid: a fast cloud miss gives layer 1 for that turn (never the device); two misses switch to the rules; the cloud comes back after 60 s', async () => {
    const h = brainSession('hybrid');
    // Wave 10, decision 3: with no device, a turn whose words could be said tries the cloud even
    // while it is off (layer 1 may not word the reply). Only a turn the brief keeps silent waits for
    // the retry time: the turn at 30 s is one.
    h.policy.briefPatch = (request) => (request.turn.text === 'Can the amount be zero?'
      ? { callBrain: true, mustReply: false, maySpeak: false, addressed: false }
      : { callBrain: true, mustReply: false, maySpeak: true, addressed: false });
    let cloudUp = false;
    h.ai.on('interviewerTurn', (input, opts) => {
      const engine = opts?.engines?.[0];
      if (engine === 'cloud' && !cloudUp) throw new AiMissError('interviewerTurn', 'cloud', 'badOutput', 'miss');
      return answered(verdict(input.turn.heard), { source: engine === 'cloud' ? 'cloud' : 'on_device' });
    });
    await h.start();
    expect(h.view().interviewer).toMatchObject({ mode: 'hybrid', engine: 'cloud', lastSwitch: null });
    const t1 = await oneTurn(h, 10, 'Is that okay');
    expect(t1?.brain).toBeNull();
    expect(h.view().interviewer?.lastSwitch).toBeNull();
    const t2 = await oneTurn(h, 20, 'What do you mean');
    expect(t2?.brain).toBeNull();
    expect(h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { from: 'cloud', to: 'rules', reason: 'misses' } });
    await oneTurn(h, 30, 'Can the amount be zero?');
    expect(h.ai.callsOf('interviewerTurn').map((c) => c.opts?.engines)).toEqual([['cloud'], ['cloud']]);
    cloudUp = true;
    const back = await oneTurn(h, 90, 'Is that right?');
    expect(back?.brain?.engine).toBe('cloud');
    expect(h.view().interviewer).toMatchObject({ engine: 'cloud', lastSwitch: { from: 'rules', to: 'cloud', reason: 'back' } });
    expect(h.ai.callsOf('interviewerTurn').every((c) => c.opts?.engines?.[0] === 'cloud')).toBe(true);
  });

  it('hybrid: a 429 switches to the rules at once; offline leaves no privacy row', async () => {
    const quota = brainSession('hybrid');
    quota.ai.on('interviewerTurn', () => { throw new AiMissError('interviewerTurn', 'cloud', 'quota', '429'); });
    await quota.start();
    const t1 = await oneTurn(quota, 10, 'Is that okay');
    expect(t1?.brain).toBeNull();
    expect(quota.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { from: 'cloud', to: 'rules', reason: 'quota' } });
    expect(quota.ai.callsOf('interviewerTurn').map((c) => c.opts?.engines)).toEqual([['cloud']]);

    const offline = brainSession('hybrid');
    offline.world.online = false;
    offline.ai.on('interviewerTurn', () => { throw new AiMissError('interviewerTurn', 'cloud', 'offline', 'no network'); });
    await offline.start();
    await oneTurn(offline, 10, 'Is that okay');
    expect(offline.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { reason: 'offline' } });
    expect(offline.view().privacyLog.some((e) => e.what === 'Interviewer turn')).toBe(false);
  });

  it('with routing.deviceBrain true the device is still the private engine (the wave-3 behaviour)', async () => {
    const h = setupV3('R', { interviewMode: 'private', routing: { deviceBrain: true } });
    h.policy.briefPatch = { callBrain: true, mustReply: true };
    h.ai.on('interviewerTurn', (input) => answered(verdict(input.turn.heard), { source: 'on_device' }));
    await h.start();
    expect(h.view().interviewer?.engine).toBe('device');
    const t1 = await oneTurn(h, 10, 'Is that okay');
    expect(t1?.brain?.engine).toBe('device');
  });
});

describe('N-m1 / N-m2: the outbox order at the end of a turn', () => {
  /** A turn that ends on a finished sentence while an unprompted line was decided during it. */
  async function turnWithTick(h: ReturnType<typeof setupV3>, words: string): Promise<void> {
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    h.speech.interim(words);
    h.policy.on('tick', { move: 'timeWarning' as never, say: FIVE, unprompted: true }, { once: true });
    await goTo(h, 11.5);
    h.speech.voiceOff();
    h.speech.segment(words);
    h.speech.interim('');
    h.speaker.auto = false;
  }

  /** Plays each line for about a second; returns the texts in the order they started. */
  async function playAll(h: ReturnType<typeof setupV3>, until: number): Promise<string[]> {
    let startedAt = 0;
    let seen = 0;
    for (let t = 11.6; t < until; t += 0.05) {
      await goTo(h, t);
      if (h.speaker.spoken.length > seen) {
        seen = h.speaker.spoken.length;
        startedAt = t;
      }
      if (h.speaker.playing && t - startedAt >= 1) h.speaker.finish();
    }
    return h.speaker.texts();
  }

  it('N-m1: the reply to a turn plays before an unprompted line decided during that turn', async () => {
    const h = setupV3('R');
    h.policy.onTurn(() => ({ move: 'ack', say: 'Okay, all positive.' }));
    await turnWithTick(h, 'I will assume the coins are all positive');
    expect(await playAll(h, 22)).toEqual(['Okay, all positive.', FIVE]);
  });

  it('N-m1: an unprompted line waits while the turn\'s reply is still being worded (an AI call in the decision)', async () => {
    const h = setupV3('R');
    const gate = defer<void>();
    h.ai.on('answerClarification', async () => {
      await gate.promise;
      return answered({ answer: 'Yes, every coin is a positive number.' }, { source: 'rule' });
    });
    h.policy.onTurn(() => ({ move: 'answer', effects: ['answerQuestion'] }));
    await turnWithTick(h, 'can I assume the coins are positive');
    await goTo(h, 17);
    expect(h.speaker.texts()).toEqual([]);
    gate.resolve();
    expect(await playAll(h, 24)).toEqual(['Yes, every coin is a positive number.', FIVE]);
  });

  it('N-m1 + N-m2: a closing reply plays first and nothing starts after it', async () => {
    const h = setupV3('R');
    const CLOSING = 'Thanks, that is the end of the interview.';
    h.policy.onTurn(() => ({ move: 'ack', say: CLOSING, effects: ['finish'] }));
    await turnWithTick(h, 'no I do not have any questions');
    expect(await playAll(h, 22)).toEqual([CLOSING]);
    expect(h.view().status).not.toBe('live');
    expect(h.interviewerLines()).toEqual(expect.not.arrayContaining([FIVE]));
  });

  it('N-m2: a reply to a turn that closed while the closing line played never starts after it', async () => {
    const h = setupV3('R', { headphones: true });
    const CLOSING = 'Thanks, that is the end of the interview. You did well on the base case and the loop. Good luck with the rest.';
    let n = 0;
    h.policy.onTurn(() => {
      n += 1;
      return n === 1 ? { move: 'ack', say: CLOSING, effects: ['finish'] } : { move: 'ack', say: 'Okay.' };
    });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    h.speech.interim('no I do not have any questions');
    await goTo(h, 12);
    h.speech.voiceOff();
    h.speech.segment('no I do not have any questions');
    h.speech.interim('');
    h.speaker.auto = false;
    await goTo(h, 15);
    h.speech.voiceOn();
    h.speech.interim('thank you');
    await goTo(h, 15.5);
    h.speech.voiceOff();
    h.speech.segment('thank you');
    h.speech.interim('');
    await goTo(h, 25);
    h.speaker.auto = true;
    h.speaker.finish();
    await goTo(h, 26);
    expect(h.speaker.texts()).toEqual([CLOSING]);
    expect(h.interviewerLines().at(-1)).toBe(CLOSING);
    expect(h.view().status).not.toBe('live');
  });
});

describe('decision 4 (flow side): typed text right after a spoken turn is a turn of its own', () => {
  it('both turns reach the policy in order; the spoken turn, whose reply the typed turn will drop, makes no brain call', async () => {
    const h = setupV3('S');
    const hearGate = defer<void>();
    const SPOKEN = 'bottom up bottom up greedy infinity';
    const TYPED = 'What is the largest amount?';
    h.ai.on('hearTurn', async () => {
      await hearGate.promise;
      return answered({ text: SPOKEN, lang: 'en', original: null }, { source: 'on_device' });
    });
    h.ai.on('interviewerTurn', (input) => answered(verdict(input.turn.heard), { source: 'cloud' }));
    h.policy.briefPatch = { callBrain: true, mustReply: true };
    h.policy.onTurn((event) => ({ move: 'answer', say: event.turn.typed ? 'The amount is at most 10,000.' : 'Okay.' }));
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    h.speech.interim(SPOKEN);
    await goTo(h, 11);
    h.speech.segment(SPOKEN);
    h.speech.interim('');
    h.speech.voiceOff();
    await h.settle();
    // What Turns.typed() does with an open spoken turn (decision 4): it closes it as a turn of its
    // own, then hands the typed text over as a separate closed turn.
    h.actions.ask();
    h.actions.say(TYPED);
    await h.settle();
    hearGate.resolve();
    await goTo(h, 20);
    const turns = turnsOf(h.policy.events);
    expect(turns.map((e) => [e.turn.text, e.turn.typed])).toEqual([[SPOKEN, false], [TYPED, true]]);
    expect(turns[1]?.turn.draft).toBe(TYPED);
    const calls = h.ai.callsOf('interviewerTurn');
    expect(calls.map((c) => c.input.turn.typed)).toEqual([true]);
    expect(turns[0]?.brain).toBeNull();
    expect(turns[1]?.brain?.engine).toBe('cloud');
    expect(h.interviewerLines()).not.toContain('Okay.');
  });
});
