// Wave 5, session package, the pipeline and the outbox: a filler turn never costs the turn before
// it its model call (flow-review m1), the wordless hold that looks at voice still going on (N-m3),
// the closing line waits for voice (N-m4), an unprompted line decided during the wordless start of
// a turn (turns-review m3), and ticks for the policy's safety net (decision 1).

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { answered, defer } from './testkit/fakes';
import { goTo, interviewerAct, setupV3, speak } from './testkit/v3';
import type { V3Harness } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const spokenOf = (events: PolicyEvent[]): Spoken[] => events.filter((e): e is Spoken => e.kind === 'spoken');
const TWELVE = 'There are at most twelve coin values.';
const CLOSING = 'Thanks, that is the end of the interview.';
const ASK_APPROACH = 'Before you code, can you walk me through your approach?';

/** Words said from now on, one every `wordMs`, while the VAD already hears voice. */
async function words(h: V3Harness, text: string, wordMs = 150): Promise<void> {
  for (const word of text.split(' ')) {
    h.engine.said.push({ at: h.clock.now() + wordMs / 2, word });
    await h.clock.advance(wordMs);
  }
}

describe('flow-review m1: a filler turn', () => {
  it('a later spoken turn that is only filler is a turn like any other: it stops the earlier call, and the model reads both', async () => {
    const h = setupV3();
    const gate = defer<void>();
    h.ai.on('interviewerAct', async () => {
      await gate.promise;
      return answered(interviewerAct({ reply: TWELVE }), { source: 'cloud' });
    });
    h.policy.onTurn((e) => ({ move: 'react', say: e.act?.reply ?? null, words: 'brain' }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, text: 'can the amount be zero' });
    await goTo(h, 14);
    await speak(h, { startedAt: 14, endedAt: 14.5, text: 'um' });
    await goTo(h, 21);
    gate.resolve();
    await goTo(h, 25);
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toEqual(['can the amount be zero um']);
    expect(h.ai.callsOf('interviewerAct').map((c) => c.input.turn)).toEqual(['can the amount be zero', 'can the amount be zero um']);
    expect(turnsOf(h.policy.events)[0]?.act?.reply).toBe(TWELVE);
  });
});

describe('N-m3: the wordless hold looks at voice that is still going on', () => {
  it('N-m3: a reply ready while the candidate keeps talking with no word yet does not start at 1.2 s', async () => {
    const h = setupV3();
    const gate = defer<void>();
    h.ai.on('interviewerAct', async () => {
      await gate.promise;
      return answered(interviewerAct({ reply: TWELVE }), { source: 'cloud' });
    });
    h.policy.onTurn((e) => (e.turn.typed ? { move: 'react', say: e.act?.reply ?? TWELVE, words: 'brain' } : { move: 'silent' }));
    await h.start();
    await goTo(h, 10);
    h.actions.say('How many coins can there be?');
    await goTo(h, 10.5);
    h.speech.voiceOn();
    await goTo(h, 11);
    gate.resolve();
    await goTo(h, 12.6);
    expect(h.speaker.texts()).toEqual([]);
    // The first word comes late: the reply waited, and the candidate keeps the floor.
    await words(h, 'so I was thinking about the limits');
    h.speech.voiceOff();
    await goTo(h, 20);
    expect(spokenOf(h.policy.events).find((s) => s.line === TWELVE)?.outcome).toBe('dropped');
  });
});

describe('N-m4: the closing line and the candidate', () => {
  it('N-m4: the closing line waits while voice with no word yet goes on', async () => {
    const h = setupV3();
    h.policy.onTurn(() => {
      h.speech.voiceOn();
      return { move: 'ack', say: CLOSING, effects: ['finish'] };
    }, { once: true });
    await h.start();
    await goTo(h, 10);
    h.actions.say('No questions.');
    await goTo(h, 10.8);
    expect(h.speaker.texts()).not.toContain(CLOSING);
    h.speech.voiceOff();
    await goTo(h, 15);
    expect(h.speaker.texts()).toContain(CLOSING);
    expect(h.view().status).not.toBe('live');
  });
});

describe('turns-review m3: an unprompted line decided during the wordless start of a turn', () => {
  it('m3: it is not dropped as stale when the first word comes; it plays after the turn', async () => {
    const h = setupV3();
    h.policy.on('codeChanged', { move: 'react', say: ASK_APPROACH, unprompted: true }, { once: true });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 10.3);
    h.actions.setCode('def coin_change(coins, amount):\n    dp = [0] * (amount + 1)\n');
    await goTo(h, 10.8);
    expect(h.policy.count('codeChanged')).toBeGreaterThan(0);
    await words(h, 'so I think I will use a table', 100);
    h.speech.voiceOff();
    await goTo(h, 30);
    expect(spokenOf(h.policy.events).map((s) => [s.line, s.outcome])).toEqual([[ASK_APPROACH, 'played']]);
  });
});

describe('decision 1 (session part): ticks reach the policy while its question is pending', () => {
  it('decision 1: after a turn, ticks come within 5 s while no turn is open', async () => {
    const h = setupV3();
    h.policy.state = { ...h.policy.state, pending: 'selfAssess' };
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 12, text: 'I would use a table which means you need' });
    await goTo(h, 25);
    const closedAt = turnsOf(h.policy.events)[0]?.at ?? Number.POSITIVE_INFINITY;
    const ticks = h.policy.events.filter((e) => e.kind === 'tick' && e.at > closedAt && e.at <= closedAt + 5);
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    expect(h.view().turnOpen).toBe(false);
  });
});
