// Wave 4, the turn side: typed text as its own turn, the private-mode voice, code read aloud, and
// what the wave-3 re-check left open (TT-M3, TT-M6, TT-m6 / review m1, N-m5). Each test names the
// decision or finding it covers and fails on the wave-4 baseline (9110345).

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { answered } from './testkit/fakes';
import { candidateLines, goTo, setupV3, speak } from './testkit/v3';
import { WORDLESS_CLOSE_MS, WORDLESS_HEAR_WAIT_MS } from './turns';
import { TEXT_ONLY_NOTE } from './voice';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const floorsOf = (events: PolicyEvent[]) => events.filter((e): e is Extract<PolicyEvent, { kind: 'floor' }> => e.kind === 'floor');
const POLL_SEC = 0.15;

describe('decision 4: typed text is its own turn', () => {
  it('decision 4: a typed question never joins the spoken draft; the draft closes first as its own turn', async () => {
    const h = setupV3('R');
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    h.speech.interim('bottom up bottom up greedy infinity');
    await goTo(h, 11);
    h.actions.say('Can the amount be zero?');
    await h.settle();
    h.speech.voiceOff();
    await goTo(h, 20);
    const turns = turnsOf(h.policy.events);
    expect(turns.map((e) => [e.turn.text, e.turn.typed])).toEqual([
      ['bottom up bottom up greedy infinity', false],
      ['Can the amount be zero?', true],
    ]);
    expect(turns[1]?.turn.closedBy).toBe('typed');
  });

  it('decision 4: a turn the VAD opened with no words is discarded, and only the typed turn is left', async () => {
    const h = setupV3('R');
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 10.2);
    h.actions.say('Can the amount be zero?');
    await h.settle();
    h.speech.voiceOff();
    await goTo(h, 20);
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toEqual(['Can the amount be zero?']);
    expect(candidateLines(h).map((l) => l.text)).toEqual(['Can the amount be zero?']);
  });
});

describe('decision 2: private mode speaks only with a voice on the device', () => {
  async function session(mode: 'private' | 'hybrid', hasDeviceVoice: boolean) {
    const h = setupV3('R', { interviewMode: mode });
    h.speaker.hasDeviceVoice = hasDeviceVoice;
    h.policy.on('start', { move: 'opening', say: 'Here is the problem. Return the fewest coins.' });
    h.policy.onText('repeat', { move: 'repeat', replayRate: 1 });
    h.policy.onTurn({ move: 'ack', say: 'Line 11 is `return dp[amount]`.' });
    await h.start();
    h.actions.say('why does it crash');
    await goTo(h, 5);
    h.actions.say('could you repeat that');
    await goTo(h, 10);
    const line = h.view().lines.find((l) => l.who === 'interviewer');
    if (line) h.actions.replay(line.id, 0.75);
    await goTo(h, 15);
    return h;
  }

  it('decision 2: private mode: every line, Replay and "repeat that" included, goes out deviceOnly (and localOnly)', async () => {
    const h = await session('private', true);
    expect(h.speaker.spoken.length).toBeGreaterThanOrEqual(4);
    for (const s of h.speaker.spoken) expect(s.opts, s.text).toMatchObject({ deviceOnly: true, localOnly: true });
    expect(h.systemLines()).not.toContain(TEXT_ONLY_NOTE);
  });

  it('decision 2: private mode on a browser without a device voice: one system line says the interviewer is text only', async () => {
    const h = await session('private', false);
    expect(h.systemLines().filter((t) => t === TEXT_ONLY_NOTE)).toHaveLength(1);
    // Wave 5 (speech-review m1): the session asked once and knows there is no device voice, so the
    // speaker is not given the lines at all (it would wait for the voice list on each one).
    expect(h.speaker.spoken).toEqual([]);
    expect(h.interviewerLines().length).toBeGreaterThanOrEqual(3);
  });

  it('decision 2: hybrid mode: no line is deviceOnly, and no text-only line', async () => {
    const h = await session('hybrid', false);
    for (const s of h.speaker.spoken) expect(s.opts?.deviceOnly, s.text).not.toBe(true);
    expect(h.systemLines()).not.toContain(TEXT_ONLY_NOTE);
  });

  it('decision 2: private mode in cloud mode (no on-device model, consent given) is not held to a device voice', async () => {
    const h = setupV3('R', { interviewMode: 'private', cloudMode: true });
    h.speaker.hasDeviceVoice = false;
    h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
    await h.start();
    await goTo(h, 3);
    expect(h.speaker.spoken[0]?.opts?.deviceOnly).not.toBe(true);
    expect(h.systemLines()).not.toContain(TEXT_ONLY_NOTE);
  });
});

describe('decision 6: code read aloud', () => {
  it('decision 6: the speaker gets the spoken form of a code span; the transcript keeps the code', async () => {
    const h = setupV3('R');
    const LINE = 'Line 11, `if dp[amount] == 999999 :`, parses fine. What caused the IndexError on line 10?';
    h.policy.onTurn({ move: 'answer', say: LINE });
    await h.start();
    h.actions.say('check line 11');
    await goTo(h, 5);
    expect(h.interviewerLines()).toContain(LINE);
    expect(h.speaker.texts()).toContain('Line 11, if dp of amount equals 999999, parses fine. What caused the IndexError on line 10?');
  });
});

describe('TT-M3 (rest): the late echo final when the next line starts at once', () => {
  it('TT-M3: the promoted echo of line 1 arriving while line 2 plays is not a turn', async () => {
    const h = setupV3('R', { headphones: true });
    const LINE = 'Given a list of coin values and an amount, return the fewest coins that make the amount.';
    h.policy.on('start', { move: 'opening', say: LINE });
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    h.speaker.auto = false;
    await h.start();
    await goTo(h, 1);
    h.policy.on('tick', { move: 'checkIn' as never, say: 'Take your time and think out loud.', unprompted: true }, { once: true });
    const echo = 'given a list of coin values and an amount return the fewest coins';
    h.speech.interim(echo);
    await goTo(h, 5);
    h.speaker.finish();
    await goTo(h, 5.1);
    await goTo(h, 5.8);
    h.speech.segment(echo);
    h.speech.interim('');
    await goTo(h, 7);
    h.speaker.finish();
    h.speaker.auto = true;
    await goTo(h, 20);
    expect(turnsOf(h.policy.events)).toHaveLength(0);
    expect(candidateLines(h)).toHaveLength(0);
  });
});

describe('TT-M6 (rest): a wordless turn waiting on hearing', () => {
  // Wave 5, decision 4: the tail rule is for a line that played into an open microphone
  // (headphones); this test was "no headphones" before. Decision 2: heard only under a question.
  it('TT-M6: heard text that is the tail of the line just played (headphones: the loudspeaker) is not a turn', async () => {
    const h = setupV3('S', { headphones: true });
    h.policy.state = { ...h.policy.state, pending: 'otherCases' };
    h.policy.on('start', { move: 'opening', say: 'Here is the problem. Return the fewest coins that make the amount.' });
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    h.ai.on('hearTurn', () => answered({ text: 'fewest coins that make the amount', lang: 'en', original: null }, { source: 'on_device' }));
    h.speaker.auto = false;
    await h.start();
    await goTo(h, 5);
    h.speaker.finish();
    await h.settle();
    await goTo(h, 5.35);
    h.speech.voiceOn();
    await goTo(h, 5.9);
    h.speech.voiceOff();
    await goTo(h, 12);
    expect(h.ai.callsOf('hearTurn').length).toBeGreaterThan(0);
    expect(turnsOf(h.policy.events)).toHaveLength(0);
    expect(candidateLines(h)).toHaveLength(0);
  });

  it(`TT-M6: a hearing that does not answer holds a wordless turn ${WORDLESS_CLOSE_MS + WORDLESS_HEAR_WAIT_MS} ms of quiet at most`, async () => {
    const h = setupV3('S');
    h.policy.state = { ...h.policy.state, pending: 'otherCases' };
    h.ai.on('hearTurn', () => new Promise(() => {}));
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 10.5);
    h.speech.voiceOff();
    await goTo(h, 10.5 + (WORDLESS_CLOSE_MS + WORDLESS_HEAR_WAIT_MS) / 1000 + POLL_SEC);
    expect(h.ai.callsOf('hearTurn').length).toBeGreaterThan(0);
    expect(h.view().turnOpen).toBe(false);
    await goTo(h, 20);
    expect(h.policy.count('turn')).toBe(0);
  });

  it('TT-M6: a cough (voice, no words) never opens the floor for the policy; words do', async () => {
    const h = setupV3('R');
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 10.4);
    h.speech.voiceOff();
    await goTo(h, 13);
    expect(floorsOf(h.policy.events).some((e) => e.open)).toBe(false);
    await speak(h, { startedAt: 20, endedAt: 21, draft: 'can the amount be zero' });
    await goTo(h, 25);
    expect(floorsOf(h.policy.events).filter((e) => e.open)).toHaveLength(1);
  });
});

describe('TT-m6 / review m1: a short answer right after a line', () => {
  it('TT-m6: "yes" said 50 ms after the line ends, for 400 ms, missed by the recogniser, is heard and becomes the turn', async () => {
    const h = setupV3('S', { headphones: true });
    h.policy.state = { ...h.policy.state, pending: 'otherCases' };
    h.policy.on('start', { move: 'opening', say: 'Can the amount be zero?' });
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    h.ai.on('hearTurn', () => answered({ text: 'yes', lang: 'en', original: null }, { source: 'on_device' }));
    h.speaker.auto = false;
    await h.start();
    await goTo(h, 5);
    h.speaker.finish();
    await h.settle();
    await goTo(h, 5.05);
    h.speech.voiceOn();
    await goTo(h, 5.45);
    h.speech.voiceOff();
    await goTo(h, 15);
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toEqual(['yes']);
    expect(floorsOf(h.policy.events)[0]?.open).toBe(true);
  });
});

describe('N-m5: a one-word answer equal to the last word of the previous turn', () => {
  it('N-m5: "right" after the interviewer asked about it is an answer, not a late final', async () => {
    const h = setupV3('R');
    h.policy.onTurn({ move: 'ack', say: 'So the window only moves right?' }, { once: true });
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 7, draft: 'then I move the pointer right' });
    // The reply starts once the quiet is more than 3.5 s (wave 8: not equal to it), at the next look.
    await goTo(h, 10.6);
    expect(h.interviewerLines()).toContain('So the window only moves right?');
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await speak(h, { startedAt: 11, endedAt: 11.4, draft: 'right' });
    await goTo(h, 16);
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toEqual(['then I move the pointer right', 'right']);
  });

  it('N-m5: with no line in between, the same one-word final is still a late final', async () => {
    const h = setupV3('R');
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 7, draft: 'then I move the pointer right' });
    // The reply starts once the quiet is more than 3.5 s (wave 8: not equal to it), at the next look.
    await goTo(h, 10.6);
    h.speech.segment('right');
    await goTo(h, 16);
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toEqual(['then I move the pointer right']);
  });
});

describe('review m5: a spoken complexity claim closes at 1.2 s', () => {
  it('review m5: "it is o of n" under a complexity question closes on the addressed rule', async () => {
    const h = setupV3('R');
    h.policy.state = { ...h.policy.state, pending: 'complexity' };
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: 'it is o of n' });
    await goTo(h, 20);
    const [turn] = turnsOf(h.policy.events);
    expect(turn?.at).toBeLessThanOrEqual(11 + 1.2 + POLL_SEC);
  });
});
