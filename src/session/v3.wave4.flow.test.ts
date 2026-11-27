// Wave 4 (flow package): the reply to a turn goes before an unprompted line and nothing starts
// after the closing line (N-m1, N-m2), and typed text after a spoken turn is a turn of its own that
// does not wait for a model call the spoken turn no longer needs (decision 4).

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { answered, defer } from './testkit/fakes';
import { goTo, interviewerAct, setupV3, talk } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const FIVE = 'Five minutes left.';

describe('N-m1 / N-m2: the outbox order at the end of a turn', () => {
  /** A turn that ends on a finished sentence while an unprompted line was decided during it. */
  async function turnWithTick(h: ReturnType<typeof setupV3>, words: string): Promise<void> {
    await h.start();
    await goTo(h, 10);
    h.policy.on('tick', { move: 'timeWarning' as never, say: FIVE, unprompted: true }, { once: true });
    await talk(h, h.engine, words, 1500 / words.split(' ').length);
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
    const h = setupV3();
    h.policy.onTurn(() => ({ move: 'ack', say: 'Okay, all positive.' }));
    await turnWithTick(h, 'I will assume the coins are all positive');
    expect(await playAll(h, 22)).toEqual(['Okay, all positive.', FIVE]);
  });

  it('N-m1: an unprompted line waits while the model is still deciding the turn\'s reply', async () => {
    const h = setupV3();
    const gate = defer<void>();
    h.ai.on('interviewerAct', async () => {
      await gate.promise;
      return answered(interviewerAct({ reply: 'Yes, every coin is a positive number.' }), { source: 'cloud' });
    });
    h.policy.onTurn((e) => ({ move: 'react', say: e.act?.reply ?? null, words: 'brain' }));
    await turnWithTick(h, 'can I assume the coins are positive');
    await goTo(h, 17);
    expect(h.speaker.texts()).toEqual([]);
    gate.resolve();
    expect(await playAll(h, 24)).toEqual(['Yes, every coin is a positive number.', FIVE]);
  });

  it('N-m1 + N-m2: a closing reply plays first and nothing starts after it', async () => {
    const h = setupV3();
    const CLOSING = 'Thanks, that is the end of the interview.';
    h.policy.onTurn(() => ({ move: 'ack', say: CLOSING, effects: ['finish'] }));
    await turnWithTick(h, 'no I do not have any questions');
    expect(await playAll(h, 22)).toEqual([CLOSING]);
    expect(h.view().status).not.toBe('live');
    expect(h.interviewerLines()).toEqual(expect.not.arrayContaining([FIVE]));
  });
});

describe('decision 4 (flow side): typed text right after a spoken turn is a turn of its own', () => {
  it('both turns reach the policy in order; the spoken turn, whose reply the typed turn will drop, makes no model call', async () => {
    const h = setupV3();
    const hearGate = defer<void>();
    const SPOKEN = 'bottom up bottom up greedy infinity';
    const TYPED = 'What is the largest amount?';
    h.engine.gate = hearGate.promise;
    h.ai.on('interviewerAct', () => answered(interviewerAct({ reply: 'There are at most twelve coin values.' }), { source: 'cloud' }));
    h.policy.onTurn((event) => ({ move: 'react', say: event.turn.typed ? 'The amount is at most 10,000.' : 'Okay.' }));
    await h.start();
    await goTo(h, 10);
    await talk(h, h.engine, SPOKEN, 1000 / SPOKEN.split(' ').length);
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
    const calls = h.ai.callsOf('interviewerAct');
    expect(calls.map((c) => c.input.turn)).toEqual([TYPED]);
    expect(turns[0]?.act).toBeNull();
    expect(turns[1]?.act?.reply).toBe('There are at most twelve coin values.');
    expect(h.interviewerLines()).not.toContain('Okay.');
  });
});
