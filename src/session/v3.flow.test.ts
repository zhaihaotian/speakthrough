// v0.3 session: speculative hearing, the brain's engines, code facts and the coach gate.

import { describe, expect, it } from 'vitest';
import { AiAbortedError, AiMissError, DEFAULT_ROUTING } from '@/contracts';
import type { BrainVerdict, PolicyEvent } from '@/contracts';
import {
  CODE_AT_464_NO_COLON, CODE_AT_464_PARSES, SYNTAX_AT_464_NO_COLON, layer1Info, scriptedBrainTurn, turnText,
} from './fixtures/evidenceCoinChange';
import { answered, defer } from './testkit/fakes';
import { candidateLines, goTo, segment, setupV3, speak } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');

/** The fixture's scripted verdict for segment 2 (a question and its reply), heard as given. */
function verdict(heard: string): BrainVerdict {
  const scripted = scriptedBrainTurn(2);
  if (!scripted) throw new Error('the fixture has no scripted brain turn for segment 2');
  return { ...scripted.verdict, heard };
}

describe('A28: speculative hearing', () => {
  it('A28: starts at 600 ms of silence, is aborted when voice resumes, and only the same audio replaces the draft', async () => {
    const h = setupV3('S');
    const signals: AbortSignal[] = [];
    const gates: ReturnType<typeof defer<void>>[] = [];
    h.ai.on('hearTurn', async (_input, opts) => {
      const gate = defer<void>();
      gates.push(gate);
      if (opts?.signal) signals.push(opts.signal);
      await gate.promise;
      if (opts?.signal?.aborted) throw new AiAbortedError('hearTurn');
      // As long as the draft: the fit rule (wave 4, turns review m3) refuses a 2-word piece for a 9-word draft.
      return answered({ text: `so the DP array has amount plus one entries, heard ${gates.length}`, lang: 'en', original: null }, { source: 'on_device' });
    });
    await h.start();
    await goTo(h, 5);
    h.speech.voiceOn();
    h.speech.segment('so the dp array has');
    await goTo(h, 6);
    h.speech.voiceOff();
    await goTo(h, 6.55);
    expect(h.ai.callsOf('hearTurn')).toHaveLength(0);
    await goTo(h, 6.7);
    const first = h.ai.callsOf('hearTurn');
    expect(first).toHaveLength(1);
    expect(first[0]?.opts).toMatchObject({ speculative: true, engines: ['device'] });
    // Voice resumes before it answered: aborted.
    h.speech.voiceOn();
    await goTo(h, 6.9);
    expect(signals[0]?.aborted).toBe(true);
    h.speech.segment('amount plus one entries');
    h.speech.voiceOff();
    await goTo(h, 7.7);
    expect(h.ai.callsOf('hearTurn')).toHaveLength(2);
    gates[0]?.resolve();
    gates[1]?.resolve();
    await goTo(h, 12);
    const [turn] = turnsOf(h.policy.events);
    expect(turn?.turn.text).toBe('so the DP array has amount plus one entries, heard 2');
    expect(candidateLines(h)[0]).toMatchObject({ text: 'so the DP array has amount plus one entries, heard 2', heardAs: 'so the dp array has amount plus one entries', stage: 'heard' });
  });

  it('A28: an answer that came back but no longer matches the audio is not used', async () => {
    const h = setupV3('S');
    let n = 0;
    h.ai.on('hearTurn', () => {
      n += 1;
      return answered({ text: `so we keep an array of size amount plus one, version ${n}`, lang: 'en', original: null }, { source: 'on_device' });
    });
    await h.start();
    await goTo(h, 5);
    h.speech.voiceOn();
    h.speech.segment('so we');
    await goTo(h, 6);
    h.speech.voiceOff();
    await goTo(h, 6.8);
    expect(n).toBe(1);
    // More speech after the first answer came back.
    h.speech.voiceOn();
    h.speech.segment('keep an array of size amount plus one');
    await goTo(h, 8);
    h.speech.voiceOff();
    await goTo(h, 15);
    expect(turnsOf(h.policy.events)[0]?.turn.text).toBe('so we keep an array of size amount plus one, version 2');
  });

  it('A28: a 2.5 s miss keeps the draft', async () => {
    const h = setupV3('S');
    h.ai.on('hearTurn', () => new Promise(() => {}));
    await h.start();
    await speak(h, segment(26));
    await goTo(h, 270);
    const [turn] = turnsOf(h.policy.events);
    expect(turn?.turn.text).toBe('Is that okay');
    expect(candidateLines(h)[0]).toMatchObject({ text: 'Is that okay', stage: 'draft', heardAs: null });
    // close (257 + 1.2) + what was left of the hearing deadline, then the dispatch.
    expect(turn?.at).toBeLessThanOrEqual(257 + 1.2 + DEFAULT_ROUTING.hearing.deadlineMs / 1000 + 0.6);
  });

  it('privacy: one device row per hearTurn call', async () => {
    const h = setupV3('S');
    await h.start();
    for (const i of [0, 1, 2]) await speak(h, segment(i));
    await goTo(h, 40);
    const rows = h.view().privacyLog.filter((e) => e.what === 'Hearing');
    expect(rows.length).toBe(h.ai.callsOf('hearTurn').length);
    expect(rows.every((r) => r.where === 'device' && r.data === 'your voice (one turn)')).toBe(true);
  });
});

describe('A20: the brain\'s engines', () => {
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

  it('A20 (session part): two cloud timeouts in a row move later turns to the device, with lastSwitch; the cloud is tried again after 60 s', async () => {
    const h = brainSession();
    // Wave 9, decision 2: while the cloud is off a turn that owes a reply still tries it; only
    // optional turns (maySpeak, no reply owed) wait for the retry time, so these turns are optional.
    h.policy.briefPatch = { callBrain: true, mustReply: false, maySpeak: true, addressed: false };
    let cloudUp = false;
    h.ai.on('interviewerTurn', (input, opts) => {
      const engine = opts?.engines?.[0];
      if (engine === 'cloud' && !cloudUp) throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline');
      return answered(verdict(input.turn.heard), { source: engine === 'cloud' ? 'cloud' : 'on_device' });
    });
    await h.start();
    expect(h.view().interviewer).toMatchObject({ mode: 'hybrid', engine: 'cloud', lastSwitch: null, thinking: false });
    const t1 = await oneTurn(h, 10, 'Is that okay');
    expect(t1?.brain).toBeNull();
    expect(h.view().interviewer?.lastSwitch).toBeNull();
    const t2 = await oneTurn(h, 20, 'What do you mean');
    expect(t2?.brain).toBeNull();
    expect(h.view().interviewer).toMatchObject({ engine: 'device', lastSwitch: { from: 'cloud', to: 'device', reason: 'misses' } });
    const t3 = await oneTurn(h, 30, 'Can the amount be zero?');
    expect(t3?.brain?.engine).toBe('device');
    expect(h.ai.callsOf('interviewerTurn').at(-1)?.opts).toMatchObject({ engines: ['device'], deadlineMs: DEFAULT_ROUTING.brain.deviceDeadlineMs });
    // 60 s after the switch the cloud is tried again; it answers: 'back'.
    cloudUp = true;
    const t4 = await oneTurn(h, 90, 'Is that right?');
    expect(t4?.brain?.engine).toBe('cloud');
    expect(h.view().interviewer).toMatchObject({ engine: 'cloud', lastSwitch: { from: 'device', to: 'cloud', reason: 'back' } });
    // Privacy rows: cloud and device brain calls.
    const whats = h.view().privacyLog.filter((e) => e.what === 'Interviewer turn').map((e) => e.where);
    expect(whats).toEqual(['cloud', 'cloud', 'device', 'cloud']);
  });

  it('A20 (session part): a 429 switches at once (and the same turn gets the device in the time left)', async () => {
    const h = brainSession();
    h.ai.on('interviewerTurn', (input, opts) => {
      if (opts?.engines?.[0] === 'cloud') throw new AiMissError('interviewerTurn', 'cloud', 'quota', '429');
      return answered(verdict(input.turn.heard), { source: 'on_device' });
    });
    await h.start();
    const t1 = await oneTurn(h, 10, 'Is that okay');
    expect(t1?.brain?.engine).toBe('device');
    expect(h.ai.callsOf('interviewerTurn').map((c) => c.opts?.engines)).toEqual([['cloud'], ['device']]);
    expect(h.view().interviewer).toMatchObject({ engine: 'device', lastSwitch: { reason: 'quota', from: 'cloud', to: 'device' } });
    const t2 = await oneTurn(h, 20, 'What do you mean');
    expect(t2?.brain?.engine).toBe('device');
  });

  it('engine switching: an unavailable engine is skipped at once without a banner (the rule-only client is "rules" from the first turn)', async () => {
    const h = brainSession();
    await h.start();
    const t1 = await oneTurn(h, 10, 'Is that okay');
    expect(t1?.brain).toBeNull();
    expect(h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: null });
    expect(h.ai.callsOf('interviewerTurn').map((c) => c.opts?.engines)).toEqual([['cloud'], ['device']]);
    await oneTurn(h, 20, 'What do you mean');
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(2);
    // Engines that do not exist leave no privacy row.
    expect(h.view().privacyLog.some((e) => e.what === 'Interviewer turn')).toBe(false);
  });

  it('private mode: the device engine only, prepared at Start; never the cloud', async () => {
    const h = brainSession('private');
    h.ai.on('interviewerTurn', (input) => answered(verdict(input.turn.heard), { source: 'on_device' }));
    await h.start();
    expect(h.ai.prepared).toHaveLength(1);
    expect(h.ai.prepared[0]).not.toHaveProperty('referenceSolution');
    expect(JSON.stringify(h.ai.prepared[0])).not.toContain(h.deps.problem.hidden.referenceSolution.trim().split('\n')[1]?.trim() ?? '@@');
    const t1 = await oneTurn(h, 10, 'Is that okay');
    expect(t1?.brain?.engine).toBe('device');
    expect(h.ai.callsOf('interviewerTurn').every((c) => c.opts?.engines?.[0] === 'device')).toBe(true);
  });

  it('verdict.heard replaces a draft that hearing did not replace (not typed, English)', async () => {
    const h = brainSession();
    h.ai.on('interviewerTurn', () => answered(verdict('like how many coins will it have'), { source: 'cloud' }));
    await h.start();
    const t1 = await oneTurn(h, 10, 'like how many consent will it have');
    // The policy still reads the turn's own text.
    expect(t1?.turn.text).toBe('like how many consent will it have');
    expect(candidateLines(h)[0]).toMatchObject({ text: 'like how many coins will it have', heardAs: 'like how many consent will it have', heardBy: 'cloud', stage: 'heard' });
  });

  it('the brain gets the notes, the brief, the code, the recent lines and the turn', async () => {
    const h = setupV3('S');
    await h.start();
    for (const i of [0, 1, 2]) await speak(h, segment(i));
    await goTo(h, 45);
    const call = h.ai.callsOf('interviewerTurn')[0];
    expect(call?.input.turn).toEqual({ draft: turnText(2, 'draft'), heard: turnText(2, 'heard'), typed: false, lang: 'en' });
    expect(call?.input.notes.problemId).toBe('coin-change');
    expect(call?.input.brief.callBrain).toBe(true);
    expect(call?.input.code).toBe(h.view().code);
    expect(call?.opts).toMatchObject({ engines: ['cloud'], deadlineMs: DEFAULT_ROUTING.brain.cloudDeadlineMs });
    expect(turnsOf(h.policy.events)[0]?.brain).toEqual(scriptedBrainTurn(2, { engine: 'cloud' }));
    // Layer 1 classified the heard text with the rules only.
    expect(h.ai.callsOf('classifyUtterance')[0]?.opts).toMatchObject({ ruleOnly: true });
    expect(turnsOf(h.policy.events)[0]?.turn.info).toEqual(layer1Info(2, 'heard'));
  });
});

describe('A12: code facts handed to the brief and the turn', () => {
  it.each([
    ['A12a (session part): line 11 parses', CODE_AT_464_PARSES, { ok: true, line: null, message: null }],
    ['A12b (session part): line 11 lacks its colon', CODE_AT_464_NO_COLON, SYNTAX_AT_464_NO_COLON],
  ] as const)('%s', async (_name, code, syntax) => {
    for (const track of ['S', 'R'] as const) {
      const h = setupV3(track);
      h.runner.syntax = { ...syntax };
      await h.start();
      await goTo(h, 455);
      h.actions.setCode(code);
      await speak(h, segment(34));
      await goTo(h, 470);
      const request = h.policy.briefs[0];
      const line11 = code.split('\n')[10]?.trimEnd();
      expect(request?.facts.lines).toEqual([{ line: 11, text: line11 }]);
      expect(request?.facts.syntax).toEqual(syntax);
      expect(h.runner.checked.at(-1)).toBe(code);
      expect(turnsOf(h.policy.events)[0]?.facts).toEqual(request?.facts);
      expect(turnsOf(h.policy.events)[0]?.turn.info.category).toBe('codeQuestion');
      h.actions.dispose();
    }
  });

  it('a syntax check slower than 300 ms counts as unknown (null)', async () => {
    const h = setupV3('R');
    h.runner.checkGate = defer<void>();
    await h.start();
    await speak(h, segment(34));
    await goTo(h, 470);
    expect(h.policy.briefs[0]?.facts.syntax).toBeNull();
    expect(h.policy.count('turn')).toBe(1);
  });
});

describe('A22 / A16: the coach gate', () => {
  const LONG = 'So I will keep an array where each entry holds the fewest coins for that amount';

  it('A22 (session part): polishEnglish reads the heard text; no live tip when hearing changed a word', async () => {
    const h = setupV3('S');
    h.ai.on('hearTurn', () => answered({ text: LONG, lang: 'en', original: null }, { source: 'on_device' }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 14, draft: LONG });
    await goTo(h, 20);
    // Same words: the gate is open, and the coach reads the heard text.
    expect(h.ai.callsOf('polishEnglish').map((c) => c.input.utterance)).toEqual([LONG]);
    h.ai.on('hearTurn', () => answered({ text: `${LONG} too`, lang: 'en', original: null }, { source: 'on_device' }));
    await speak(h, { startedAt: 30, endedAt: 34, draft: LONG });
    await goTo(h, 40);
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(1);
  });

  it('A22 (session part): no live tip on turns under 6 words or Chinese turns', async () => {
    const h = setupV3('R');
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: 'so we keep it' });
    await goTo(h, 20);
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(0);
  });

  it('A16 (session part): no coach tip on the frustration turn; the interview continues', async () => {
    for (const track of ['S', 'R'] as const) {
      const h = setupV3(track);
      h.ai.on('polishEnglish', () => ({ said: 'so frustrating', better: 'quite frustrating', why: null }));
      await h.start();
      await speak(h, segment(39));
      await goTo(h, 556);
      expect(h.ai.callsOf('polishEnglish')).toHaveLength(0);
      expect(h.view().tips).toHaveLength(0);
      expect(h.policy.count('turn')).toBe(1);
      expect(h.view().status).toBe('live');
    }
  });
});
