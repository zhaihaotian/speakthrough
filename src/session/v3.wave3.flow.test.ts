// Fix wave 3 (flow package): the end of the interview never hangs, a turn without words does not
// hold the floor, late results wait for the open turn, Ask in the hearing window, turns decided
// after the playing line, and one voice (decision 1).

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { WORDLESS_HOLD_CAP_MS, WORDLESS_HOLD_MS } from './outbox';
import { answered, defer } from './testkit/fakes';
import { goTo, interviewerAct, setupV3, talk } from './testkit/v3';
import type { V3Harness } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const spokenOf = (events: PolicyEvent[]): Spoken[] => events.filter((e): e is Spoken => e.kind === 'spoken');
const TWELVE = 'There are at most twelve coin values.';
const ASK_APPROACH = 'Before you code, can you walk me through your approach?';

/** Words said from now on, one every `wordMs`, while the VAD already hears voice. */
async function words(h: V3Harness, text: string, wordMs = 100): Promise<void> {
  for (const word of text.split(' ')) {
    h.engine.said.push({ at: h.clock.now() + wordMs / 2, word });
    await h.clock.advance(wordMs);
  }
}

describe('TT-M1: the end of the interview never hangs', () => {
  it('TT-M1: a turn that opens between the last answer and the closing line does not hold the closing line or the finish', async () => {
    const h = setupV3();
    let n = 0;
    h.policy.onTurn(() => {
      n += 1;
      if (n === 1) {
        // The candidate starts talking again before the closing line could play.
        h.speech.voiceOn();
        h.engine.said.push({ at: h.clock.now() + 100, word: 'thank' }, { at: h.clock.now() + 300, word: 'you' });
        return { move: 'ack', say: 'Thanks, that is the end of the interview.', effects: ['finish'] };
      }
      return { move: 'ack', say: 'ok' };
    });
    await h.start();
    await goTo(h, 10);
    await talk(h, h.engine, 'no I do not have any questions', 280);
    await goTo(h, 15);
    await words(h, 'so much for your time', 200);
    h.speech.voiceOff();
    await goTo(h, 30);
    expect(h.speaker.texts()).toContain('Thanks, that is the end of the interview.');
    expect(h.view().status).not.toBe('live');
    expect(h.speaker.texts()).not.toContain('ok');
  });
});

describe('TT-M6 (outbox part): a turn without words', () => {
  // Wave 5 (N-m3): the 1.2 s count only the quiet; voice still going on holds the reply up to
  // WORDLESS_HOLD_CAP_MS (was: 1.2 s in all, even while the voice went on).
  it('TT-M6: holds a ready reply for at most about 3 s while the noise goes on', async () => {
    const h = setupV3();
    const gate = defer<void>();
    h.ai.on('interviewerAct', async () => {
      await gate.promise;
      return answered(interviewerAct({ reply: TWELVE }), { source: 'cloud' });
    });
    h.policy.onTurn((e) => ({ move: 'react', say: e.act?.reply ?? TWELVE, words: 'brain' }));
    await h.start();
    await goTo(h, 10);
    h.actions.say('How many coins can there be?');
    await goTo(h, 10.5);
    // A noise the VAD takes for voice: a turn opens, no word ever comes.
    h.speech.voiceOn();
    await goTo(h, 11);
    expect(h.view().turnOpen).toBe(true);
    gate.resolve();
    await goTo(h, 11.6);
    expect(h.speaker.texts()).toEqual([]);
    await goTo(h, 11 + WORDLESS_HOLD_MS / 1000 + 0.3);
    expect(h.speaker.texts()).toEqual([]);
    await goTo(h, 11 + WORDLESS_HOLD_CAP_MS / 1000 + 0.3);
    expect(h.speaker.texts()).toEqual([TWELVE]);
    h.speech.voiceOff();
  });

  it('TT-M6: does not drop an unprompted line that waits for quiet; the line plays after the quiet', async () => {
    const h = setupV3();
    h.policy.on('codeChanged', { move: 'react', say: ASK_APPROACH, unprompted: true }, { once: true });
    // Long enough that the line is still waiting for quiet when the turn opens.
    h.routing.floor = { ...h.routing.floor, unpromptedQuietMs: 12_000 };
    await h.start();
    await goTo(h, 5);
    h.actions.setCode('def coin_change(coins, amount):\n    dp = [0] * (amount + 1)\n');
    await goTo(h, 11);
    // The line is waiting for quiet when the turn opens.
    expect(h.policy.count('codeChanged')).toBeGreaterThan(0);
    expect(h.speaker.texts()).toEqual([]);
    h.speech.voiceOn();
    await goTo(h, 11.3);
    h.speech.voiceOff();
    await goTo(h, 22);
    expect(h.speaker.texts()).toEqual([]);
    await goTo(h, 25);
    expect(spokenOf(h.policy.events).map((s) => [s.line, s.outcome])).toEqual([[ASK_APPROACH, 'played']]);
    expect(h.speaker.texts()).toEqual([ASK_APPROACH]);
  });

  it('TT-M6: a turn with words still drops the unprompted line that waited before it', async () => {
    const h = setupV3();
    h.policy.on('codeChanged', { move: 'react', say: ASK_APPROACH, unprompted: true }, { once: true });
    // Long enough that the line is still waiting for quiet when the turn opens.
    h.routing.floor = { ...h.routing.floor, unpromptedQuietMs: 12_000 };
    await h.start();
    await goTo(h, 5);
    h.actions.setCode('def coin_change(coins, amount):\n    dp = [0] * (amount + 1)\n');
    await goTo(h, 11);
    // The line is waiting for quiet when the turn opens.
    expect(h.policy.count('codeChanged')).toBeGreaterThan(0);
    expect(h.speaker.texts()).toEqual([]);
    await talk(h, h.engine, 'so I think I will use a table', 140);
    await goTo(h, 30);
    expect(spokenOf(h.policy.events).map((s) => [s.line, s.outcome])).toEqual([[ASK_APPROACH, 'dropped']]);
    expect(h.speaker.texts()).toEqual([]);
  });
});

describe('TT-M7: a judged result that arrives while a turn is open', () => {
  it('TT-M7: is decided after that turn, and its line is said', async () => {
    const h = setupV3();
    h.runner.judgeGate = defer<void>();
    h.policy.on('doneButton', { move: 'silent', effects: ['judge'] });
    h.policy.on('judged', { move: 'react', say: 'All tests pass. Walk me through it.' });
    h.policy.onTurn({ move: 'silent' });
    await h.start();
    await goTo(h, 10);
    h.actions.setCode('def coin_change(coins, amount):\n    return 0\n');
    h.actions.done();
    await goTo(h, 10.5);
    h.speech.voiceOn();
    await words(h, 'so the complexity is');
    await goTo(h, 11);
    h.runner.judgeGate.resolve();
    await goTo(h, 11.5);
    expect(h.policy.count('judged')).toBe(0);
    await words(h, 'amount times coins');
    h.speech.voiceOff();
    await goTo(h, 20);
    const kinds = h.policy.kinds().filter((k) => k === 'turn' || k === 'judged');
    expect(kinds).toEqual(['turn', 'judged']);
    expect(h.speaker.texts()).toContain('All tests pass. Walk me through it.');
  });
});

describe('TT-m1: Ask in the hearing window', () => {
  it('TT-m1: Ask while a closed turn is still being heard answers that turn as closed by Ask; no separate ask event', async () => {
    const h = setupV3();
    const hearGate = defer<void>();
    await h.start();
    await goTo(h, 10);
    await talk(h, h.engine, 'so the amount', 300);
    h.engine.gate = hearGate.promise;
    await talk(h, h.engine, 'can be zero', 300);
    // A complete sentence whose caption never landed closes after 2.5 s plus the hearing deadline;
    // the close's own hearing is still running.
    await goTo(h, 17);
    expect(h.view().turnOpen).toBe(false);
    expect(h.policy.count('turn')).toBe(0);
    h.actions.ask();
    h.engine.gate = null;
    hearGate.resolve();
    await goTo(h, 20);
    expect(turnsOf(h.policy.events).map((t) => [t.turn.closedBy, t.turn.text])).toEqual([['ask', 'so the amount can be zero']]);
  });
});

describe('TT-m5: a turn decided while a line is playing', () => {
  it('TT-m5: is decided after that line\'s spoken event', async () => {
    const h = setupV3();
    h.speaker.auto = false;
    h.policy.onTurn({ move: 'react', say: TWELVE }, { once: true });
    await h.start();
    if (h.speaker.playing) h.speaker.finish();
    await h.settle();
    h.policy.onTurn({ move: 'react', say: 'Yes, it can be zero.' });
    h.policy.onTurn({ move: 'react', say: TWELVE }, { once: true });
    await goTo(h, 10);
    h.actions.say('How many coins can there be?');
    await goTo(h, 10.5);
    expect(h.speaker.playing).toBe(true);
    const callsBefore = h.ai.callsOf('interviewerAct').length;
    h.actions.say('Can the amount be zero?');
    await goTo(h, 11.5);
    expect(h.ai.callsOf('interviewerAct')).toHaveLength(callsBefore);
    h.speaker.finish();
    await goTo(h, 12);
    const spokenAt = h.policy.events.findIndex((e) => e.kind === 'spoken' && e.line === TWELVE);
    expect(spokenAt).toBeGreaterThanOrEqual(0);
    expect(h.policy.events.findIndex((e) => e.kind === 'turn' && e.turn.text === 'Can the amount be zero?')).toBeGreaterThan(spokenAt);
  });

  it('TT-m5: the wait is bounded when the line never ends', async () => {
    const h = setupV3();
    h.speaker.auto = false;
    await h.start();
    if (h.speaker.playing) h.speaker.finish();
    await h.settle();
    h.policy.onTurn({ move: 'react', say: TWELVE }, { once: true });
    await goTo(h, 10);
    h.actions.say('How many coins can there be?');
    await goTo(h, 10.5);
    h.actions.say('Can the amount be zero?');
    await goTo(h, 18);
    expect(h.policy.count('turn')).toBe(2);
  });
});
