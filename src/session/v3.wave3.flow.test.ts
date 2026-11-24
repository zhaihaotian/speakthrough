// v0.3 session, fix wave 3 (flow package): the end of the interview never hangs, a turn without
// words does not hold the floor, late results wait for the open turn, Ask in the hearing window,
// engine fallback within the turn, briefs after the playing line, one voice (decision 1), and
// answers said again.

import { describe, expect, it } from 'vitest';
import { AiMissError } from '@/contracts';
import type { BrainVerdict, PolicyEvent } from '@/contracts';
import { scriptedBrainTurn } from './fixtures/evidenceCoinChange';
import { WORDLESS_HOLD_CAP_MS, WORDLESS_HOLD_MS } from './outbox';
import { answered, defer } from './testkit/fakes';
import { goTo, setupV3, speak } from './testkit/v3';
import { sayAgain } from './effectsText';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const spokenOf = (events: PolicyEvent[]): Spoken[] => events.filter((e): e is Spoken => e.kind === 'spoken');
const TWELVE = 'There are at most twelve coin values.';
const ASK_APPROACH = 'Before you code, can you walk me through your approach?';

function verdict(heard: string, say = TWELVE): BrainVerdict {
  const scripted = scriptedBrainTurn(2);
  if (!scripted) throw new Error('the fixture has no scripted brain turn for segment 2');
  return { ...scripted.verdict, heard, say };
}

describe('TT-M1: the end of the interview never hangs', () => {
  it('TT-M1: a turn that opens between the last answer and the closing line does not hold the closing line or the finish', async () => {
    const h = setupV3('R');
    let n = 0;
    h.policy.onTurn(() => {
      n += 1;
      if (n === 1) {
        // The candidate starts talking again before the closing line could play.
        h.speech.voiceOn();
        h.speech.interim('thank you');
        return { move: 'ack', say: 'Thanks, that is the end of the interview.', effects: ['finish'] };
      }
      return { move: 'ack', say: 'ok' };
    });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    h.speech.interim('no I do not have any questions');
    await goTo(h, 12);
    h.speech.voiceOff();
    h.speech.segment('no I do not have any questions');
    h.speech.interim('');
    await goTo(h, 16);
    h.speech.interim('thank you so much for your time');
    h.speech.voiceOff();
    h.speech.segment('thank you so much for your time');
    h.speech.interim('');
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
    const h = setupV3('R');
    h.policy.briefPatch = { callBrain: true };
    const gate = defer<void>();
    h.ai.on('interviewerTurn', async (input) => {
      await gate.promise;
      return answered(verdict(input.turn.heard), { source: 'cloud' });
    });
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? TWELVE, words: 'brain' }));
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
    const h = setupV3('R');
    h.policy.on('codeChanged', { move: 'askApproachFirst', say: ASK_APPROACH, unprompted: true }, { once: true });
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
    const h = setupV3('R');
    h.policy.on('codeChanged', { move: 'askApproachFirst', say: ASK_APPROACH, unprompted: true }, { once: true });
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
    h.speech.interim('so I think');
    await goTo(h, 12);
    h.speech.segment('so I think I will use a table');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, 30);
    expect(spokenOf(h.policy.events).map((s) => [s.line, s.outcome])).toEqual([[ASK_APPROACH, 'dropped']]);
    expect(h.speaker.texts()).toEqual([]);
  });
});

describe('TT-M7: a judged result that arrives while a turn is open', () => {
  it('TT-M7: is decided after that turn, and its line is said', async () => {
    const h = setupV3('R');
    h.runner.judgeGate = defer<void>();
    h.policy.on('doneButton', { move: 'silent', effects: ['judge'] });
    h.policy.on('judged', { move: 'askWalkthrough', say: 'All tests pass. Walk me through it.' });
    h.policy.onTurn({ move: 'silent' });
    await h.start();
    await goTo(h, 10);
    h.actions.setCode('def coin_change(coins, amount):\n    return 0\n');
    h.actions.done();
    await goTo(h, 10.5);
    h.speech.voiceOn();
    h.speech.interim('so the complexity is');
    await goTo(h, 11);
    h.runner.judgeGate.resolve();
    await goTo(h, 11.5);
    expect(h.policy.count('judged')).toBe(0);
    h.speech.segment('so the complexity is amount times coins');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, 20);
    const kinds = h.policy.kinds().filter((k) => k === 'turn' || k === 'judged');
    expect(kinds).toEqual(['turn', 'judged']);
    expect(h.speaker.texts()).toContain('All tests pass. Walk me through it.');
  });
});

describe('TT-m1: Ask in the hearing window', () => {
  it('TT-m1: Ask just after a silence close answers that turn as closed by Ask; no separate ask event', async () => {
    const h = setupV3('S');
    const hearGate = defer<void>();
    h.ai.on('hearTurn', async () => {
      await hearGate.promise;
      throw new AiMissError('hearTurn', 'device', 'badOutput', 'late');
    });
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 12, draft: 'so the amount can be zero' });
    // A complete sentence closes 2.5 s after the voice; hearing is still running.
    await goTo(h, 15);
    expect(h.view().turnOpen).toBe(false);
    expect(h.policy.count('turn')).toBe(0);
    h.actions.ask();
    hearGate.resolve();
    await goTo(h, 20);
    expect(h.policy.count('ask')).toBe(0);
    expect(turnsOf(h.policy.events).map((t) => t.turn.closedBy)).toEqual(['ask']);
  });
});

describe('TT-m4 / PRIV-m1 / PRIV-m2: the brain engines', () => {
  function brainSession(mode: 'hybrid' | 'private' = 'hybrid') {
    // The device as a second engine is the routing.deviceBrain=true path (wave 4, decision 1).
    const h = setupV3('R', { interviewMode: mode, routing: { deviceBrain: true } });
    h.policy.briefPatch = { callBrain: true, mustReply: true };
    return h;
  }

  async function oneTurn(h: ReturnType<typeof brainSession>, at: number, words: string): Promise<TurnEvent | undefined> {
    await speak(h, { startedAt: at, endedAt: at + 1, draft: words });
    await goTo(h, at + 6);
    return turnsOf(h.policy.events).at(-1);
  }

  it('TT-m4: a fast cloud miss gives the same turn to the device in the time left; a cloud timeout does not', async () => {
    const h = brainSession();
    let reason: 'badOutput' | 'timeout' = 'badOutput';
    h.ai.on('interviewerTurn', (input, opts) => {
      if (opts?.engines?.[0] === 'cloud') throw new AiMissError('interviewerTurn', 'cloud', reason, 'miss');
      return answered(verdict(input.turn.heard), { source: 'on_device' });
    });
    await h.start();
    const t1 = await oneTurn(h, 10, 'Is that okay');
    expect(t1?.brain?.engine).toBe('device');
    const calls = h.ai.callsOf('interviewerTurn');
    expect(calls.map((c) => c.opts?.engines)).toEqual([['cloud'], ['device']]);
    expect(calls[1]?.opts?.deadlineMs).toBeLessThanOrEqual(3500);
    reason = 'timeout';
    const t2 = await oneTurn(h, 20, 'What do you mean');
    expect(t2?.brain).toBeNull();
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(3);
  });

  it('TT-m4: private mode: two device timeouts in a row move later turns to the rules; the device is tried again after 60 s', async () => {
    const h = brainSession('private');
    let wedged = true;
    h.ai.on('interviewerTurn', (input, opts) => {
      expect(opts?.engines).toEqual(['device']);
      if (wedged) throw new AiMissError('interviewerTurn', 'device', 'timeout', 'deadline');
      return answered(verdict(input.turn.heard), { source: 'on_device' });
    });
    await h.start();
    await oneTurn(h, 10, 'Is that okay');
    expect(h.view().interviewer?.engine).toBe('device');
    await oneTurn(h, 20, 'What do you mean');
    expect(h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { from: 'device', to: 'rules', reason: 'misses' } });
    await oneTurn(h, 30, 'Can the amount be zero?');
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(2);
    wedged = false;
    const back = await oneTurn(h, 90, 'Is that right?');
    expect(back?.brain?.engine).toBe('device');
    expect(h.view().interviewer).toMatchObject({ engine: 'device', lastSwitch: { from: 'rules', to: 'device', reason: 'back' } });
  });

  it('PRIV-m1 / PRIV-m2: offline, the refused cloud call leaves no cloud privacy row, and the same turn gets the device', async () => {
    const h = brainSession();
    h.world.online = false;
    h.ai.on('interviewerTurn', (input, opts) => {
      if (opts?.engines?.[0] === 'cloud') throw new AiMissError('interviewerTurn', 'cloud', 'offline', 'no network');
      return answered(verdict(input.turn.heard), { source: 'on_device' });
    });
    await h.start();
    const t1 = await oneTurn(h, 10, 'Is that okay');
    expect(t1?.brain?.engine).toBe('device');
    expect(h.view().interviewer).toMatchObject({ engine: 'device', lastSwitch: { reason: 'offline' } });
    const rows = h.view().privacyLog.filter((e) => e.what === 'Interviewer turn').map((e) => e.where);
    expect(rows).toEqual(['device']);
  });
});

describe('TT-m5: a turn decided while a line is playing', () => {
  it('TT-m5: is briefed after that line\'s spoken event', async () => {
    const h = setupV3('R');
    h.speaker.auto = false;
    h.policy.onTurn({ move: 'answer', say: TWELVE }, { once: true });
    await h.start();
    if (h.speaker.playing) h.speaker.finish();
    await h.settle();
    h.policy.onTurn({ move: 'answer', say: 'Yes, it can be zero.' });
    h.policy.onTurn({ move: 'answer', say: TWELVE }, { once: true });
    await goTo(h, 10);
    h.actions.say('How many coins can there be?');
    await goTo(h, 10.5);
    expect(h.speaker.playing).toBe(true);
    const briefsBefore = h.policy.briefs.length;
    h.actions.say('Can the amount be zero?');
    await goTo(h, 11.5);
    expect(h.policy.briefs.length).toBe(briefsBefore);
    h.speaker.finish();
    await goTo(h, 12);
    const spokenAt = h.policy.events.findIndex((e) => e.kind === 'spoken' && e.line === TWELVE);
    expect(spokenAt).toBeGreaterThanOrEqual(0);
    expect(h.policy.briefAtEvent.at(-1)).toBeGreaterThan(spokenAt);
    expect(h.policy.events.findIndex((e) => e.kind === 'turn' && e.turn.text === 'Can the amount be zero?')).toBeGreaterThan(spokenAt);
  });

  it('TT-m5: the wait is bounded when the line never ends', async () => {
    const h = setupV3('R');
    h.speaker.auto = false;
    await h.start();
    if (h.speaker.playing) h.speaker.finish();
    await h.settle();
    h.policy.onTurn({ move: 'answer', say: TWELVE }, { once: true });
    await goTo(h, 10);
    h.actions.say('How many coins can there be?');
    await goTo(h, 10.5);
    h.actions.say('Can the amount be zero?');
    await goTo(h, 18);
    expect(h.policy.count('turn')).toBe(2);
  });
});

describe('decision 1 on the v0.3 path: one voice, no per-line sniffing', () => {
  it('decision 1 (flow part): in hybrid mode a brain line that quotes the candidate\'s own name is not marked localOnly', async () => {
    const h = setupV3('R');
    const QUOTE = 'Where does best_count change in your loop?';
    h.policy.briefPatch = { callBrain: true };
    h.ai.on('interviewerTurn', (input) => answered(verdict(input.turn.heard, QUOTE), { source: 'cloud' }));
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? null, words: 'brain' }));
    await h.start();
    await goTo(h, 10);
    h.actions.setCode('def coin_change(coins, amount):\n    best_count = 0\n    return best_count\n');
    h.actions.say('Is this loop right?');
    await goTo(h, 15);
    const line = h.speaker.spoken.find((s) => s.text.includes('best_count'));
    expect(line).toBeDefined();
    expect(line?.opts?.localOnly ?? false).toBe(false);
  });
});

describe('ACC-m3 / ACC-m10: answers', () => {
  const SAME = 'The amount is at most 20,000.';

  it('ACC-m3: an answer given before is said again with a lead-in that changes each time; never "Like I said", never an exact duplicate', async () => {
    const h = setupV3('R');
    h.policy.onTurn({ move: 'answer', effects: ['answerQuestion'] });
    h.ai.on('answerClarification', () => answered({ answer: SAME }, { source: 'rule' }));
    await h.start();
    for (const [i, q] of ['How big is the amount?', 'What is the maximum of the amount?', 'And the amount limit again?'].entries()) {
      await goTo(h, 10 + i * 10);
      h.actions.say(q);
    }
    await goTo(h, 40);
    const lines = h.interviewerLines().filter((l) => l.includes(SAME));
    expect(lines).toHaveLength(3);
    expect(new Set(lines).size).toBe(3);
    expect(lines[0]).toBe(SAME);
    for (const l of lines) expect(l).not.toMatch(/like I said/i);
  });

  it('ACC-m3: sayAgain is pure and never repeats a line already said', () => {
    const said: string[] = [];
    for (let i = 0; i < 10; i += 1) said.push(sayAgain(SAME, said));
    expect(new Set(said).size).toBe(10);
    expect(sayAgain('New fact.', said)).toBe('New fact.');
  });

  it('ACC-m10: the last-resort clarification line is not "That\'s up to you"', async () => {
    const h = setupV3('R');
    h.policy.onTurn({ move: 'answer', effects: ['answerQuestion'] });
    h.ai.on('answerClarification', () => { throw new Error('no model'); });
    await h.start();
    await goTo(h, 10);
    h.actions.say('Will several threads call this at once?');
    await goTo(h, 15);
    expect(h.interviewerLines().at(-1)).toBe("I'd take the simplest reading. What would you assume?");
    expect(h.interviewerLines().join(' ')).not.toMatch(/up to you/i);
  });
});
