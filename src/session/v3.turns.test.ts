// The turn assembler on the one speech path: the VAD opens a turn, the chosen engine's live
// captions grow its line, silence after the caption that covers the last voice closes it, and that
// caption is the turn's text. Driven through the real controller with the scripted policy, the fake
// engine (it hears the words said inside each clip) and the fake microphone.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import type { PolicyEvent } from '@/contracts';
import { EVIDENCE_TURNS, turnText } from './fixtures/evidenceCoinChange';
import { hearingFailed } from './hearing';
import { answered, defer } from './testkit/fakes';
import { candidateLines, goTo, interviewerAct, segment, setupV3, speak, talk } from './testkit/v3';
import { AFTER_PLAYBACK_MS, WORDLESS_CLOSE_MS, WORDLESS_MAX_MS } from './turns';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const FLOOR = DEFAULT_ROUTING.floor;

describe('turns from the speech engine', () => {
  it('A1 (session part): segments 0-2 make ONE candidate line, the engine\'s text, closed 1.2 s after the last voice', async () => {
    const h = setupV3();
    h.policy.onTurn((e) => ({ move: 'react', say: e.act?.reply ?? 'There are at most 12 coin values.' }));
    h.ai.on('interviewerAct', () => answered(interviewerAct({ reply: 'At most twelve.' }), { source: 'cloud' }));
    await h.start();
    for (const i of [0, 1, 2]) await speak(h, segment(i));
    await goTo(h, 45);
    const lines = candidateLines(h);
    expect(lines).toHaveLength(1);
    const text = [0, 1, 2].map((i) => segment(i).heard).join(' ');
    expect(lines[0]).toMatchObject({ text, stage: 'heard', heardBy: 'on_device', heardWith: 'nano', open: false });
    const [turn] = turnsOf(h.policy.events);
    expect(turn?.turn).toMatchObject({ text, draft: text, closedBy: 'silence', typed: false, lang: 'en' });
    expect(turn?.heardAt).toBeCloseTo(36, 1);
    // An addressed ending ("…will it have?"): 1.2 s after the last voiced moment.
    expect(turn?.at).toBeCloseTo(36 + FLOOR.addressedMs / 1000, 0);
    expect(h.interviewerLines()).toEqual(['At most twelve.']);
  });

  it('A2 (session part): segments 4-10 give one candidate line', async () => {
    const h = setupV3();
    await h.start();
    for (const i of [4, 5, 6, 7, 8, 9, 10]) await speak(h, segment(i));
    await goTo(h, 130);
    expect(candidateLines(h)).toHaveLength(1);
    expect(turnsOf(h.policy.events)).toHaveLength(1);
  });

  it('the evidence timeline gives one line per EVIDENCE_TURNS turn up to segment 30', async () => {
    const h = setupV3();
    await h.start();
    for (let i = 0; i <= 30; i += 1) await speak(h, segment(i));
    await goTo(h, 385);
    const expected = EVIDENCE_TURNS.filter((t) => (t[t.length - 1] ?? 99) <= 30).map((t) => turnText(t[t.length - 1] ?? 0, 'heard'));
    // Each turn's own words (a continuation is read joined with the turn before it, `text`).
    expect(turnsOf(h.policy.events).map((e) => e.turn.draft)).toEqual(expected);
    expect(candidateLines(h)).toHaveLength(expected.length);
  });

  it('while open, the line grows with the live captions (stage draft) and the room shows the caption', async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 5);
    h.speech.voiceOn();
    const said = 'so we keep a table of the fewest coins for every amount up to the target';
    for (const word of said.split(' ')) {
      await h.clock.advance(300);
      h.engine.said.push({ at: h.clock.now() - 150, word });
    }
    const open = candidateLines(h)[0];
    expect(open).toMatchObject({ open: true, stage: 'draft' });
    expect(open?.text.split(' ').length).toBeGreaterThan(4);
    expect(said.startsWith(open?.text ?? 'x')).toBe(true);
    expect(h.view().liveCaption).toBe(open?.text);
    expect(h.engine.captions).toBeGreaterThan(1);
    h.speech.voiceOff();
    await goTo(h, 15);
    expect(candidateLines(h)[0]).toMatchObject({ text: said, stage: 'heard', open: false });
    expect(h.view().liveCaption).toBe('');
  });

  it.each([
    ['is that okay', FLOOR.addressedMs],
    ['we fill the table from the bottom up', FLOOR.completeMs],
    ['assume that we have a', FLOOR.danglingMs],
  ])('"%s" closes %i ms after the last voice', async (said, closeMs) => {
    const h = setupV3();
    await h.start();
    await goTo(h, 5);
    await talk(h, h.engine, said);
    const lastVoice = h.speech.lastVoiceAt();
    await h.clock.advance(closeMs - 200);
    expect(h.policy.count('turn')).toBe(0);
    await h.clock.advance(400);
    expect(h.policy.count('turn')).toBe(1);
    expect(turnsOf(h.policy.events)[0]?.at).toBeCloseTo((lastVoice + closeMs) / 1000, 0);
  });

  it('a turn never closes on stale words: it waits for the caption that covers the last voice', async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 5);
    await talk(h, h.engine, 'so the answer is');
    const slow = defer<void>();
    h.engine.gate = slow.promise;
    await talk(h, h.engine, 'is that okay');
    await h.clock.advance(FLOOR.danglingMs + 500);
    expect(h.policy.count('turn')).toBe(0);
    h.engine.gate = null;
    slow.resolve();
    await h.clock.advance(200);
    expect(turnsOf(h.policy.events)[0]?.turn.text).toBe('so the answer is is that okay');
  });

  it('A10 (session part): voice with no words is the room: no line, no turn, no floor', async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 5);
    // A cough: voice, and the engine hears nothing.
    h.speech.voiceOn();
    await h.clock.advance(400);
    h.speech.voiceOff();
    await h.clock.advance(WORDLESS_CLOSE_MS + 500);
    expect(candidateLines(h)).toHaveLength(0);
    expect(h.policy.count('turn')).toBe(0);
    expect(h.policy.count('floor')).toBe(0);
    expect(h.engine.finals).toBe(0);
  });

  it('A10 (session part): a turn of only filler words is a turn: the interviewer model hears it', async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 5);
    await talk(h, h.engine, 'um uh');
    await h.clock.advance(10_000);
    expect(candidateLines(h).map((l) => l.text)).toEqual(['um uh']);
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toEqual(['um uh']);
    expect(h.ai.callsOf('interviewerAct')[0]?.input.turn).toBe('um uh');
  });

  it(`voice with no word for ${WORDLESS_MAX_MS} ms is discarded unheard, and the next voice starts fresh`, async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await h.clock.advance(WORDLESS_MAX_MS + 200);
    expect(candidateLines(h)).toHaveLength(0);
    h.speech.voiceOff();
    await h.clock.advance(500);
    await talk(h, h.engine, 'okay so bottom up');
    await h.clock.advance(4000);
    const [turn] = turnsOf(h.policy.events);
    expect(turn?.turn.text).toBe('okay so bottom up');
    expect(turn?.turn.startedAt).toBeGreaterThan(10 + WORDLESS_MAX_MS / 1000);
  });

  it('a final hearing that fails after its retry is a plain line; the turn is dropped and the model is not asked', async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 5);
    h.engine.misses = ['offline'];
    await talk(h, h.engine, 'so I would start with');
    // Every hearing from now fails: the captions, the close's hearing and its retry.
    h.engine.misses = ['offline', 'offline', 'offline', 'offline', 'offline', 'offline', 'offline', 'offline'];
    await talk(h, h.engine, 'a hash map');
    await h.clock.advance(10_000);
    expect(h.systemLines()).toContain(hearingFailed('nano'));
    expect(candidateLines(h)).toHaveLength(0);
    expect(h.policy.count('turn')).toBe(0);
    expect(h.ai.callsOf('interviewerAct')).toHaveLength(0);
  });

  it('Ordering 2: floor open at the open, floor closed only after the turn\'s dispatch', async () => {
    const h = setupV3();
    await h.start();
    await speak(h, segment(26));
    await goTo(h, 262);
    expect(h.policy.kinds().filter((k) => k === 'floor' || k === 'turn')).toEqual(['floor', 'turn', 'floor']);
    const floors = h.policy.events.filter((e) => e.kind === 'floor');
    expect(floors.map((e) => e.kind === 'floor' && e.open)).toEqual([true, false]);
  });

  it('A27: typed text closes at once and skips hearing; Ask closes the open turn; the cap closes at 45 s', async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 10);
    h.actions.say('Can the amount be zero?');
    await h.settle();
    let turns = turnsOf(h.policy.events);
    expect(turns[0]?.turn).toMatchObject({ text: 'Can the amount be zero?', typed: true, closedBy: 'typed' });
    expect(turns[0]?.at).toBeCloseTo(10, 2);
    expect(h.ai.callsOf('hearTurn')).toHaveLength(0);

    // Ask closes a spoken turn at once, mid-sentence: the close hears what no caption heard.
    await goTo(h, 20);
    h.speech.voiceOn();
    for (const word of 'so the base case is'.split(' ')) {
      await h.clock.advance(300);
      h.engine.said.push({ at: h.clock.now() - 150, word });
    }
    h.actions.ask();
    await h.settle();
    turns = turnsOf(h.policy.events);
    expect(turns[1]?.turn).toMatchObject({ text: 'so the base case is', closedBy: 'ask', typed: false });
    h.speech.voiceOff();

    // The 45 s cap.
    await goTo(h, 30);
    h.speech.voiceOn();
    for (let t = 0; t < FLOOR.maxTurnMs + 300; t += 600) {
      await h.clock.advance(600);
      h.engine.said.push({ at: h.clock.now() - 300, word: 'and' });
    }
    h.speech.voiceOff();
    await goTo(h, 90);
    turns = turnsOf(h.policy.events);
    expect(turns[2]?.turn.closedBy).toBe('cap');
    expect(turns[2]?.at).toBeLessThan(30 + 45 + 3);
  });

  it('Ordering 5 (decision 4): text typed while a spoken turn is open is a turn of its own, after the spoken one', async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 5);
    await talk(h, h.engine, 'so dp of i is');
    h.speech.voiceOn();
    h.actions.say('the fewest coins for amount i');
    await h.settle();
    h.speech.voiceOff();
    await goTo(h, 12);
    const turns = turnsOf(h.policy.events);
    expect(turns.map((t) => [t.turn.text, t.turn.typed])).toEqual([['so dp of i is', false], ['the fewest coins for amount i', true]]);
    expect(candidateLines(h).map((l) => l.typed === true)).toEqual([false, true]);
  });

  it('Ordering 6: while the Chinese hold key is down the close timers pause; the held speech never reaches the interviewer', async () => {
    const h = setupV3();
    h.ai.on('howToSay', () => ({ say: 'an array', alts: [] }));
    await h.start();
    await goTo(h, 5);
    await talk(h, h.engine, 'so we keep an');
    await goTo(h, 6);
    h.actions.zhBegin();
    await talk(h, h.engine, '数组');
    await goTo(h, 16);
    expect(h.policy.count('turn')).toBe(0);
    h.actions.zhEnd();
    await goTo(h, 18);
    expect(h.policy.count('turn')).toBe(0);
    await goTo(h, 21.5);
    expect(turnsOf(h.policy.events).map((t) => t.turn.text)).toEqual(['so we keep an']);
    expect(h.view().tips).toEqual([expect.objectContaining({ kind: 'howto', zh: '数组', better: 'an array' })]);
  });

  it('N-m6: a long turn passes 45 s while the hold key is down; it closes only after the hold', async () => {
    const h = setupV3();
    h.ai.on('howToSay', () => ({ say: 'a table', alts: [] }));
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    for (let t = 12; t <= 40; t += 2) {
      await goTo(h, t);
      h.engine.said.push({ at: h.clock.now() - 100, word: `step${t}` });
    }
    await goTo(h, 42);
    h.actions.zhBegin();
    await goTo(h, 60);
    expect(h.view().turnOpen).toBe(true);
    expect(h.policy.count('turn')).toBe(0);
    h.actions.zhEnd();
    await goTo(h, 60.5);
    expect(h.view().turnOpen).toBe(false);
    expect(turnsOf(h.policy.events)[0]?.turn.closedBy).toBe('cap');
    h.speech.voiceOff();
  });

  it(`no turn opens by voice alone within ${AFTER_PLAYBACK_MS} ms after a line ends; voice that goes on does open one`, async () => {
    const h = setupV3();
    h.speaker.auto = false;
    h.policy.on('start', { move: 'opening', say: 'Tell me how you would start.' });
    await h.start();
    await goTo(h, 3);
    h.speaker.finish();
    await h.clock.advance(50);
    // The loudspeaker's tail: a short voice right after the line.
    h.speech.voiceOn();
    await h.clock.advance(100);
    h.speech.voiceOff();
    await h.clock.advance(1000);
    expect(candidateLines(h)).toHaveLength(0);
    await talk(h, h.engine, 'okay so I would start with the base case');
    await h.clock.advance(4000);
    expect(turnsOf(h.policy.events)[0]?.turn.text).toBe('okay so I would start with the base case');
  });

  it('Ordering 1: a turn that closes while the model is asked about the one before stops that call; both are read as one turn', async () => {
    const h = setupV3();
    const gate = defer<void>();
    let calls = 0;
    h.ai.on('interviewerAct', async (input, opts) => {
      calls += 1;
      if (input.turn === 'Is that okay') {
        await Promise.race([gate.promise, new Promise((resolve) => { opts?.signal?.addEventListener('abort', resolve); })]);
      }
      return answered(interviewerAct({ reply: 'Sure.' }), { source: 'cloud' });
    });
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, text: 'Is that okay' });
    await goTo(h, 7.4);
    expect(calls).toBe(1);
    await speak(h, { startedAt: 7.5, endedAt: 8, text: 'What do you mean' });
    await goTo(h, 9.5);
    gate.resolve();
    await goTo(h, 12);
    const turns = turnsOf(h.policy.events);
    expect(turns.map((t) => t.turn.text)).toEqual(['Is that okay What do you mean']);
    expect(turns[0]?.act?.reply).toBe('Sure.');
  });
});
