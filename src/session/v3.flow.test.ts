// The turn path after the close: the engine's final text, the interviewer model's input, the call
// log and the coach gate.

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { turnText } from './fixtures/evidenceCoinChange';
import { candidateLines, goTo, scriptFixtureReplies, segment, setupV3, speak, talk } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');

describe('the final text of a turn', () => {
  it('captions are speculative hearings of the open turn; the one that covers the last voice is the text, with no hearing at the close', async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 5);
    await talk(h, h.engine, 'so the dp array has amount plus one entries');
    await goTo(h, 12);
    const calls = h.ai.callsOf('hearTurn');
    expect(calls.length).toBeGreaterThan(1);
    expect(calls.every((c) => c.opts?.speculative === true && c.input.purpose === 'turn' && c.input.engine === 'nano')).toBe(true);
    expect(turnsOf(h.policy.events)[0]?.turn.text).toBe('so the dp array has amount plus one entries');
    expect(candidateLines(h)[0]).toMatchObject({ text: 'so the dp array has amount plus one entries', stage: 'heard', heardWith: 'nano' });
  });

  it('the Whisper engine hears the turn, and only it', async () => {
    const h = setupV3({ speechEngine: 'whisper' });
    await h.start();
    await goTo(h, 5);
    await talk(h, h.engine, 'we fill it from the bottom up');
    await goTo(h, 12);
    expect(h.ai.callsOf('hearTurn').every((c) => c.input.engine === 'whisper')).toBe(true);
    expect(candidateLines(h)[0]).toMatchObject({ text: 'we fill it from the bottom up', heardWith: 'whisper' });
  });

  it.each(['timeout', 'badOutput'] as const)('a final hearing that misses once (%s) is asked again, the same call; the second answer is the text', async (miss) => {
    const h = setupV3();
    await h.start();
    await goTo(h, 5);
    h.engine.gate = new Promise(() => {});
    await talk(h, h.engine, 'so I would use');
    h.engine.gate = null;
    h.engine.misses = [miss];
    h.actions.ask();
    await goTo(h, 10);
    const finals = h.ai.callsOf('hearTurn').filter((c) => c.opts?.speculative !== true);
    expect(finals).toHaveLength(2);
    expect(finals[1]?.input.audio).toBe(finals[0]?.input.audio);
    expect(turnsOf(h.policy.events)[0]?.turn.text).toBe('so I would use');
  });

  it('call log: one device row per hearing call the meter counts, captions included', async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 5);
    await talk(h, h.engine, 'so the base case');
    h.actions.ask();
    await goTo(h, 12);
    const rows = h.view().privacyLog.filter((e) => e.what === 'Hearing');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows).toHaveLength(h.meter.snapshot().byTask.hearTurn?.onDevice ?? 0);
    expect(rows.every((r) => r.where === 'device')).toBe(true);
  });
});

describe('the interviewer model', () => {
  it('gets the notes, the facts, the code, the transcript and the turn; its decision reaches the policy', async () => {
    const h = setupV3();
    scriptFixtureReplies(h);
    await h.start();
    for (const i of [0, 1, 2]) await speak(h, segment(i));
    await goTo(h, 45);
    const call = h.ai.callsOf('interviewerAct')[0];
    expect(call?.input.turn).toBe(turnText(2, 'heard'));
    expect(call?.input.notes.title).toBe(h.deps.problem.title);
    expect(call?.input.facts.join(' ')).toMatch(/Hidden tests: not run yet/);
    expect(call?.input.code).toBe(h.view().code);
    expect(call?.opts?.signal).toBeDefined();
    const [turn] = turnsOf(h.policy.events);
    expect(turn?.act?.reply).toMatch(/twelve/);
    expect(turn?.latencyMs).toBe(1200);
    expect(h.view().privacyLog.some((e) => e.where === 'cloud' && e.what === 'Interviewer turn')).toBe(true);
  });
});

describe('A22 / A16: the coach gate', () => {
  const LONG = 'So I will keep an array where each entry holds the fewest coins for that amount';

  it('A22 (session part): polishEnglish reads the turn\'s text', async () => {
    const h = setupV3();
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 14, text: LONG });
    await goTo(h, 20);
    expect(h.ai.callsOf('polishEnglish').map((c) => c.input.utterance)).toEqual([LONG]);
  });

  it('A22 (session part): no live tip on turns under 6 words', async () => {
    const h = setupV3();
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, text: 'so we keep it' });
    await goTo(h, 20);
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(0);
  });

  it('A16 (session part): whether the frustration turn gets a tip is Gemini Nano\'s call (here none); the interview continues', async () => {
    const h = setupV3();
    h.ai.on('polishEnglish', () => ({ said: null, better: null, why: null }));
    await h.start();
    await speak(h, segment(39));
    await goTo(h, 556);
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(1);
    expect(h.view().tips).toHaveLength(0);
    expect(h.policy.count('turn')).toBe(1);
    expect(h.view().status).toBe('live');
  });
});
