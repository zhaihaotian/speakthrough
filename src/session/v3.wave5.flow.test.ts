// Wave 5, session package, the pipeline and the outbox: typed text answered at once (decision 5,
// flow-review m1 / m2, turns-review m5), the wordless hold that looks at voice still going on
// (N-m3), the closing line and a turn that cuts into it (N-m4), an unprompted line decided during
// the wordless start of a turn (turns-review m3), and ticks for the policy's safety net (decision 1).
// Each test fails on the wave-5 baseline (e17c83f), except the tick guard, which checks wiring.

import { describe, expect, it } from 'vitest';
import type { BrainVerdict, PolicyEvent } from '@/contracts';
import { scriptedBrainTurn } from './fixtures/evidenceCoinChange';
import { answered, defer } from './testkit/fakes';
import { candidateLines, goTo, setupV3, speak } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const spokenOf = (events: PolicyEvent[]): Spoken[] => events.filter((e): e is Spoken => e.kind === 'spoken');
const TWELVE = 'There are at most twelve coin values.';
const CLOSING = 'Thanks, that is the end of the interview.';
const ASK_APPROACH = 'Before you code, can you walk me through your approach?';

function verdict(heard: string, say = TWELVE): BrainVerdict {
  const scripted = scriptedBrainTurn(2);
  if (!scripted) throw new Error('the fixture has no scripted brain turn for segment 2');
  return { ...scripted.verdict, heard, say };
}

describe('decision 5: typed text is answered at once', () => {
  it('decision 5: the spoken turn a typed message closes keeps its draft: no hearing, no brain, no delay', async () => {
    const h = setupV3('S');
    h.policy.briefPatch = { callBrain: true };
    h.ai.on('hearTurn', () => new Promise(() => {}));
    h.ai.on('interviewerTurn', (input) => answered(verdict(input.turn.heard), { source: 'cloud' }));
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    h.speech.interim('bottom up bottom up greedy infinity');
    await goTo(h, 11);
    h.actions.say('Can the amount be zero?');
    await goTo(h, 11.5);
    h.speech.voiceOff();
    const turns = turnsOf(h.policy.events);
    expect(turns.map((e) => [e.turn.text, e.turn.typed])).toEqual([
      ['bottom up bottom up greedy infinity', false],
      ['Can the amount be zero?', true],
    ]);
    expect(turns[1]?.at).toBeLessThanOrEqual(11.5);
    expect(h.ai.callsOf('hearTurn')).toHaveLength(0);
    expect(h.ai.callsOf('interviewerTurn').map((c) => c.input.turn.heard)).toEqual(['Can the amount be zero?']);
    expect(candidateLines(h)[0]).toMatchObject({ text: 'bottom up bottom up greedy infinity', stage: 'draft' });
  });

  it('flow-review m1: a later spoken turn that turns out to be filler does not cost the earlier turn its brain', async () => {
    const h = setupV3('S', { interviewMode: 'hybrid' });
    // Turn 1's hearing must still be running when turn 2 closes.
    h.routing.hearing = { ...h.routing.hearing, deadlineMs: 20_000 };
    h.policy.briefPatch = { callBrain: true };
    const gate = defer<void>();
    let hearings = 0;
    h.ai.on('hearTurn', async () => {
      hearings += 1;
      if (hearings === 1) {
        await gate.promise;
        return answered({ text: 'can the amount be zero', lang: 'en', original: null }, { source: 'on_device' });
      }
      return answered({ text: 'um', lang: 'en', original: null }, { source: 'on_device' });
    });
    h.ai.on('interviewerTurn', (input) => answered(verdict(input.turn.heard), { source: 'cloud' }));
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? 'Yes, it can.', words: e.brain ? 'brain' : 'bank' }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: 'can the amount be zero' });
    await goTo(h, 14);
    await speak(h, { startedAt: 14, endedAt: 14.5, draft: 'and the other one' });
    await goTo(h, 19);
    gate.resolve();
    await goTo(h, 25);
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toEqual(['can the amount be zero']);
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(1);
    expect(turnsOf(h.policy.events)[0]?.brain?.engine).toBe('cloud');
  });
});

describe('N-m3: the wordless hold looks at voice that is still going on', () => {
  it('N-m3: a reply ready while the candidate keeps talking with no word yet does not start at 1.2 s', async () => {
    const h = setupV3('R');
    h.policy.briefPatch = { callBrain: true };
    const gate = defer<void>();
    h.ai.on('interviewerTurn', async (input) => {
      await gate.promise;
      return answered(verdict(input.turn.heard), { source: 'cloud' });
    });
    h.policy.onTurn((e) => (e.turn.typed ? { move: 'answer', say: e.brain?.verdict.say ?? TWELVE, words: 'brain' } : { move: 'silent' }));
    await h.start();
    await goTo(h, 10);
    h.actions.say('How many coins can there be?');
    await goTo(h, 10.5);
    h.speech.voiceOn();
    await goTo(h, 11);
    gate.resolve();
    await goTo(h, 12.6);
    expect(h.speaker.texts()).toEqual([]);
    // The recogniser's first word comes late: the reply waited, and the candidate keeps the floor.
    h.speech.interim('so I was thinking');
    await goTo(h, 13.5);
    h.speech.segment('so I was thinking about the limits');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, 20);
    expect(spokenOf(h.policy.events).find((s) => s.line === TWELVE)?.outcome).toBe('dropped');
  });
});

describe('N-m4: the closing line and the candidate', () => {
  it('N-m4: the closing line waits while voice with no word yet goes on', async () => {
    const h = setupV3('R');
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

  it('N-m4: a question that cuts into the closing line is heard to its end and handed on before the interview ends', async () => {
    const h = setupV3('R', { headphones: true });
    h.policy.onTurn({ move: 'ack', say: CLOSING, effects: ['finish'] }, { once: true });
    h.speaker.auto = false;
    await h.start();
    await goTo(h, 10);
    h.actions.say('No questions.');
    await goTo(h, 10.5);
    expect(h.speaker.playing).toBe(true);
    h.speech.voiceOn();
    h.speech.interim('actually one more thing');
    await goTo(h, 11);
    expect(h.speaker.playing).toBe(false);
    await goTo(h, 13);
    expect(h.view().status).toBe('live');
    h.speech.segment('actually one more thing can I ask about the team');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, 25);
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toContain('actually one more thing can I ask about the team');
    expect(h.view().status).not.toBe('live');
    expect(spokenOf(h.policy.events).find((s) => s.line === CLOSING)?.outcome).toBe('interrupted');
  });
});

describe('turns-review m3: an unprompted line decided during the wordless start of a turn', () => {
  it('m3: it is not dropped as stale when the first word comes; it plays after the turn', async () => {
    const h = setupV3('R');
    h.policy.on('codeChanged', { move: 'askApproachFirst', say: ASK_APPROACH, unprompted: true }, { once: true });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 10.3);
    h.actions.setCode('def coin_change(coins, amount):\n    dp = [0] * (amount + 1)\n');
    await goTo(h, 10.8);
    expect(h.policy.count('codeChanged')).toBeGreaterThan(0);
    h.speech.interim('so I think');
    await goTo(h, 11.5);
    h.speech.segment('so I think I will use a table');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, 30);
    expect(spokenOf(h.policy.events).map((s) => [s.line, s.outcome])).toEqual([[ASK_APPROACH, 'played']]);
  });
});

describe('decision 1 (session part): ticks reach the policy while its question is pending', () => {
  it('decision 1: after a turn the policy left unanswered, ticks come within 5 s while no turn is open', async () => {
    const h = setupV3('R');
    h.policy.state = { ...h.policy.state, pending: 'approach' };
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 12, draft: 'I would use a table which means you need' });
    await goTo(h, 25);
    const closedAt = turnsOf(h.policy.events)[0]?.at ?? Number.POSITIVE_INFINITY;
    const ticks = h.policy.events.filter((e) => e.kind === 'tick' && e.at > closedAt && e.at <= closedAt + 5);
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    expect(h.view().turnOpen).toBe(false);
  });
});
