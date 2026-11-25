// v0.3 session: the turn assembler, hearing and the turn pipeline, driven through the real
// controller with the scripted policy and AI fakes scripted from the evidence fixture.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import type { PolicyEvent } from '@/contracts';
import { EVIDENCE_TURNS, turnText } from './fixtures/evidenceCoinChange';
import { answered, defer } from './testkit/fakes';
import { candidateLines, goTo, segment, setupV3, speak } from './testkit/v3';
import type { Track } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const BRAIN = DEFAULT_ROUTING.brain;
const HEARING = DEFAULT_ROUTING.hearing;

describe.each(['S', 'R'] as const)('v0.3 turns, track %s', (track: Track) => {
  it(`A1 (session part): segments 0-2 make ONE candidate line, answered within the bound (${track})`, async () => {
    const h = setupV3(track);
    h.ai.on('polishEnglish', () => ({ said: 'how many consent', better: 'how many coins', why: null }));
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? 'There are at most 12 coin values.', words: e.brain ? 'brain' : 'bank' }));
    await h.start();
    for (const i of [0, 1, 2]) await speak(h, segment(i));
    await goTo(h, 45);

    const lines = candidateLines(h);
    expect(lines).toHaveLength(1);
    const [turn] = turnsOf(h.policy.events);
    expect(turn).toBeDefined();
    if (!turn) return;
    // Closed 1.2 s after the last voiced moment (36 s): an addressed ending.
    const closeAt = 36 + DEFAULT_ROUTING.floor.addressedMs / 1000;
    if (track === 'S') {
      expect(lines[0]).toMatchObject({ text: turnText(2, 'heard'), stage: 'heard', heardAs: turnText(2, 'draft'), heardBy: 'on_device', open: false });
      expect(turn.turn.text).toMatch(/coins/);
      expect(turn.brain?.verdict.say).toMatch(/twelve|12/);
      expect(turn.at).toBeLessThanOrEqual(closeAt + 0.1 + HEARING.deadlineMs / 1000 + BRAIN.cloudDeadlineMs / 1000);
    } else {
      expect(lines[0]).toMatchObject({ text: turnText(2, 'draft'), stage: 'draft', heardAs: null, open: false });
      expect(turn.brain).toBeNull();
      // Track R: the decision within 100 ms of the close.
      expect(turn.at).toBeLessThanOrEqual(closeAt + 0.1 + 0.1);
    }
    expect(turn.turn).toMatchObject({ draft: turnText(2, 'draft'), closedBy: 'silence', typed: false });
    expect(turn.heardAt).toBeCloseTo(36, 1);
    expect(h.interviewerLines()).toHaveLength(1);
    expect(h.view().tips.some((t) => /consent/i.test(t.said ?? ''))).toBe(false);
  });

  it(`A2 (session part): segments 4-10 give at most 3 candidate lines (${track})`, async () => {
    const h = setupV3(track);
    await h.start();
    for (const i of [4, 5, 6, 7, 8, 9, 10]) await speak(h, segment(i));
    await goTo(h, 130);
    expect(candidateLines(h).length).toBeLessThanOrEqual(3);
    expect(candidateLines(h)).toHaveLength(1);
    expect(turnsOf(h.policy.events)).toHaveLength(1);
  });

  it(`assembler: the evidence timeline gives one line per EVIDENCE_TURNS turn up to segment 30 (${track})`, async () => {
    const h = setupV3(track);
    await h.start();
    for (let i = 0; i <= 30; i += 1) await speak(h, segment(i));
    await goTo(h, 385);
    const expected = EVIDENCE_TURNS.filter((t) => (t[t.length - 1] ?? 99) <= 30);
    expect(candidateLines(h)).toHaveLength(expected.length);
    expect(turnsOf(h.policy.events).map((e) => e.turn.draft)).toEqual(expected.map((t) => turnText(t[t.length - 1] ?? 0, 'draft')));
  });
});

describe('v0.3 turns: closing, filler and the floor', () => {
  it('A10 (session part): a filler-only turn is discarded: no line, no turn, only the floor', async () => {
    const h = setupV3('S');
    await h.start();
    await speak(h, segment(31));
    await goTo(h, 400);
    expect(candidateLines(h)).toHaveLength(0);
    expect(h.policy.count('turn')).toBe(0);
    const floors = h.policy.events.filter((e) => e.kind === 'floor').map((e) => (e.kind === 'floor' ? e.open : null));
    expect(floors).toEqual([true, false]);
    // Filler is never sent to be heard.
    expect(h.ai.callsOf('hearTurn')).toHaveLength(0);
  });

  it('Ordering 2: floor open at the open, floor closed only after the turn\'s dispatch', async () => {
    const h = setupV3('R');
    await h.start();
    await speak(h, segment(26));
    await goTo(h, 262);
    const kinds = h.policy.kinds().filter((k) => k === 'floor' || k === 'turn');
    expect(kinds).toEqual(['floor', 'turn', 'floor']);
    const floors = h.policy.events.filter((e) => e.kind === 'floor');
    expect(floors.map((e) => e.kind === 'floor' && e.open)).toEqual([true, false]);
  });

  it('A27: typed text closes at once and skips hearing; Ask and Ctrl+Enter close the open turn; the cap closes at 45 s', async () => {
    const h = setupV3('S');
    await h.start();
    await goTo(h, 10);
    h.actions.say('Can the amount be zero?');
    await h.settle();
    let turns = turnsOf(h.policy.events);
    expect(turns[0]?.turn).toMatchObject({ text: 'Can the amount be zero?', typed: true, closedBy: 'typed' });
    expect(turns[0]?.at).toBeCloseTo(10, 2);
    expect(h.ai.callsOf('hearTurn')).toHaveLength(0);

    // Ask closes a spoken turn at once, mid-sentence.
    await goTo(h, 20);
    h.speech.voiceOn();
    h.speech.interim('so the base case is');
    await goTo(h, 21);
    h.actions.ask();
    await h.settle();
    turns = turnsOf(h.policy.events);
    expect(turns[1]?.turn).toMatchObject({ draft: 'so the base case is', closedBy: 'ask', typed: false });
    h.speech.voiceOff();

    // The 45 s cap.
    await goTo(h, 30);
    h.speech.voiceOn();
    h.speech.interim('and then');
    await goTo(h, 30 + DEFAULT_ROUTING.floor.maxTurnMs / 1000 + 0.2);
    h.speech.voiceOff();
    await goTo(h, 80);
    turns = turnsOf(h.policy.events);
    expect(turns[2]?.turn.closedBy).toBe('cap');
    expect(turns[2]?.at).toBeLessThan(30 + 45 + 3);
  });

  // Wave 4, decision 4 retired "typed text joins the open spoken turn": on the device a typed
  // question joined a garbage draft and was answered as that garbage.
  it('Ordering 5 (decision 4): text typed while a spoken turn is open is a turn of its own, after the spoken one', async () => {
    const h = setupV3('S');
    await h.start();
    await goTo(h, 5);
    h.speech.voiceOn();
    h.speech.segment('so dp of i is');
    await goTo(h, 6);
    h.actions.say('the fewest coins for amount i');
    await h.settle();
    h.speech.voiceOff();
    await goTo(h, 12);
    const turns = turnsOf(h.policy.events);
    expect(turns).toHaveLength(2);
    expect(turns[0]?.turn).toMatchObject({ draft: 'so dp of i is', typed: false });
    expect(turns[1]?.turn).toMatchObject({ text: 'the fewest coins for amount i', typed: true, closedBy: 'typed' });
    expect(candidateLines(h).map((l) => l.typed === true)).toEqual([false, true]);
  });

  it('late final de-duplication: a final repeating the closed turn\'s tail opens no turn', async () => {
    const h = setupV3('R');
    await h.start();
    await goTo(h, 5);
    h.speech.voiceOn();
    h.speech.interim('Is that okay');
    await goTo(h, 6);
    h.speech.voiceOff();
    await goTo(h, 8);
    expect(h.policy.count('turn')).toBe(1);
    // Chrome finalises the shown interim later: the same words, nothing new.
    h.speech.segment('Is that okay');
    await goTo(h, 15);
    expect(h.policy.count('turn')).toBe(1);
    expect(candidateLines(h)).toHaveLength(1);
  });

  it('Ordering 6: while the Chinese hold key is down the close timers pause', async () => {
    const h = setupV3('R');
    h.zh.hold = { zh: '数组', en: 'array', clip: null, durationMs: 2000 };
    await h.start();
    await goTo(h, 5);
    h.speech.voiceOn();
    h.speech.segment('so we keep an');
    h.speech.voiceOff();
    await goTo(h, 6);
    h.actions.zhBegin();
    await goTo(h, 16);
    expect(h.policy.count('turn')).toBe(0);
    h.actions.zhEnd();
    await goTo(h, 18);
    expect(h.policy.count('turn')).toBe(0);
    await goTo(h, 21);
    expect(h.policy.count('turn')).toBe(1);
    // The held speech never reaches the interviewer.
    expect(turnsOf(h.policy.events)[0]?.turn.text).toBe('so we keep an');
  });

  it('Ordering 1: turns go through the pipeline one at a time, first in first out', async () => {
    const h = setupV3('S');
    const gate = defer<void>();
    let calls = 0;
    // Wave 10, decision 3: a turn that needs no reply has its request stopped by a newer turn's close,
    // so the turns here owe a reply (the ordering behind a running brain call is what is tested).
    // Such a turn's cloud request is hedged: every request for the first turn waits on the gate.
    h.policy.briefPatch = { callBrain: true, mustReply: true, maySpeak: true };
    h.ai.on('interviewerTurn', async (input) => {
      calls += 1;
      if (input.turn.draft === 'Is that okay') await gate.promise;
      return answered({
        heard: input.turn.heard, kind: 'question', also: [], answersPending: false, approach: null, time: null, space: null,
        edgeIds: [], answerValue: null, lineRefs: [], act: 'reply', say: 'Sure.', intent: 'ack', guardNote: null,
      }, { source: 'cloud' });
    });
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, draft: 'Is that okay' });
    await goTo(h, 7.4);
    expect(calls).toBe(1);
    await speak(h, { startedAt: 7.5, endedAt: 8, draft: 'What do you mean' });
    await goTo(h, 9.5);
    // The second turn closed, but waits behind the first one's brain call.
    expect(h.policy.count('turn')).toBe(0);
    expect(h.policy.briefs).toHaveLength(1);
    gate.resolve();
    await goTo(h, 10);
    const turns = turnsOf(h.policy.events);
    expect(turns.map((t) => t.turn.draft)).toEqual(['Is that okay', 'What do you mean']);
    // The second brief was written after the first turn's dispatch.
    const firstTurn = h.policy.events.findIndex((e) => e.kind === 'turn');
    expect(h.policy.briefAtEvent[1]).toBeGreaterThan(firstTurn);
  });

  it('the echo filter drops words only while a line is actually playing (not 1.5 s after)', async () => {
    const h = setupV3('R', { headphones: true });
    h.speaker.auto = false;
    const LINE = 'That makes sense. What would the time and space complexity be?';
    h.policy.onTurn({ move: 'react', say: LINE }, { once: true });
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, draft: 'Is that okay' });
    await goTo(h, 7.4);
    expect(h.speaker.playing).toBe(true);
    // The loudspeaker, heard while the line plays: not a turn.
    h.speech.segment('what would the time and space complexity be');
    await goTo(h, 9);
    h.speaker.finish();
    await goTo(h, 9.5);
    expect(h.policy.count('turn')).toBe(1);
    // The same words right after the line ended are the candidate's.
    h.speech.voiceOn();
    h.speech.segment('what would the time and space complexity be');
    h.speech.voiceOff();
    await goTo(h, 15);
    expect(h.policy.count('turn')).toBe(2);
  });
});
