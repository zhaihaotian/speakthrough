// The turn path: the order of turns, replies, 'spoken', 'judged' and the floor (session.md, Ordering).

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { CODE_V1, CODE_V2, EVIDENCE_DONE_BUTTON_AT, JUDGE_V1, JUDGE_V2 } from './fixtures/evidenceCoinChange';
import { answered, defer } from './testkit/fakes';
import { candidateLines, goTo, interviewerAct, segment, setupV3, speak, talk } from './testkit/v3';
import type { V3Harness } from './testkit/v3';
import { summarizeJudge } from './versions';

type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;
const spokenOf = (events: PolicyEvent[]): Spoken[] => events.filter((e): e is Spoken => e.kind === 'spoken');
const ASK_APPROACH = 'Before you code, can you walk me through your approach?';

/** Words the candidate says from now, one every `wordMs`, while the VAD hears voice (already on). */
async function words(h: V3Harness, text: string, wordMs = 200): Promise<void> {
  for (const word of text.split(' ')) {
    h.engine.said.push({ at: h.clock.now() + wordMs / 2, word });
    await h.clock.advance(wordMs);
  }
}

describe('v0.3 ordering', () => {
  it('A9 (session part): the judged event carries summarizeJudge(result, judged code) and waits for the turn in flight', async () => {
    const h = setupV3();
    h.runner.judgeOutcomes = [JUDGE_V1];
    h.policy.on('doneButton', { move: 'silent', effects: ['judge'] });
    const actGate = defer<void>();
    h.ai.on('interviewerAct', async () => {
      await actGate.promise;
      return answered(interviewerAct({ reply: 'Sure, go ahead and run it.' }), { source: 'cloud' });
    });
    h.runner.judgeGate = defer<void>();
    await h.start();
    await goTo(h, 360);
    h.actions.setCode(CODE_V1);
    await speak(h, segment(30));
    // The button is pressed while the candidate's turn is still open; the tests run meanwhile.
    await goTo(h, 376);
    h.actions.done();
    await goTo(h, 376.2);
    expect(h.runner.judged).toEqual([CODE_V1]);
    // The turn closes at 377.5 (2.5 s after a complete sentence); its model call is out when the judge answers.
    await goTo(h, EVIDENCE_DONE_BUTTON_AT + 0.7);
    expect(h.ai.callsOf('interviewerAct')).toHaveLength(1);
    h.runner.judgeGate.resolve();
    await goTo(h, EVIDENCE_DONE_BUTTON_AT + 1);
    expect(h.policy.count('judged')).toBe(0);
    actGate.resolve();
    await goTo(h, EVIDENCE_DONE_BUTTON_AT + 1.5);
    const kinds = h.policy.kinds().filter((k) => k === 'turn' || k === 'judged' || k === 'floor' || k === 'doneButton');
    expect(kinds.slice(-4)).toEqual(['doneButton', 'turn', 'judged', 'floor']);
    const judged = h.policy.events.find((e) => e.kind === 'judged');
    expect(judged).toMatchObject({ kind: 'judged', version: 1, result: summarizeJudge(JUDGE_V1, CODE_V1) });
  });

  it("A14 (session part): the second judge carries V2's summary with V2's code", async () => {
    const h = setupV3();
    h.runner.judgeOutcomes = [JUDGE_V1, JUDGE_V2];
    h.policy.on('doneButton', { effects: ['judge'] });
    await h.start();
    await goTo(h, 375);
    h.actions.setCode(CODE_V1);
    h.actions.done();
    await goTo(h, 520);
    h.actions.setCode(CODE_V2);
    h.actions.done();
    await goTo(h, 524);
    const judged = h.policy.events.filter((e) => e.kind === 'judged');
    expect(judged).toHaveLength(2);
    expect(judged[1]).toMatchObject({ version: 2, result: summarizeJudge(JUDGE_V2, CODE_V2) });
    expect(h.runner.judged).toEqual([CODE_V1, CODE_V2]);
  });

  it('A4 (session part): an unprompted line decided while a turn is open is not said while it is open, only after the close and 2.5 s of quiet', async () => {
    const h = setupV3();
    h.policy.on('codeChanged', { move: 'react', say: ASK_APPROACH, unprompted: true });
    await h.start();
    const seg19 = segment(19);
    await goTo(h, seg19.startedAt);
    h.speech.voiceOn();
    await words(h, 'And');
    // Code arrives at 174 while the turn 19-21 is open.
    await goTo(h, 174);
    h.actions.setCode('def coin_change(coins, amount):\n    dp = [0] * (amount + 1)\n');
    await words(h, seg19.heard.split(' ').slice(1).join(' '), 300);
    await goTo(h, seg19.endedAt);
    h.speech.voiceOff();
    await speak(h, segment(20));
    await speak(h, segment(21));
    expect(h.speaker.spoken).toHaveLength(0);
    await goTo(h, 184.4);
    expect(h.speaker.spoken).toHaveLength(0);
    await goTo(h, 190);
    const closedAt = h.policy.events.find((e) => e.kind === 'turn')?.at ?? 0;
    expect(h.speaker.texts()).toEqual([ASK_APPROACH]);
    const spoken = spokenOf(h.policy.events);
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toMatchObject({ move: 'react', line: ASK_APPROACH, outcome: 'played' });
    // Played after the close and after 2.5 s of quiet since the last voiced moment (182 s).
    expect(spoken[0]?.at).toBeGreaterThanOrEqual(Math.max(closedAt, 182 + 2.5));
  });

  it('A17 (session part): an unprompted line is dropped when a turn opens first, and nothing is said while a turn is open', async () => {
    const h = setupV3();
    h.policy.on('tick', { move: 'react', say: 'Want to talk me through where you are?', unprompted: true }, { once: true });
    await h.start();
    // The tick at 1 s decides the line; the candidate starts talking before 2.5 s of quiet.
    await goTo(h, 1.2);
    await talk(h, h.engine, 'so the dp array', 200);
    await goTo(h, 12);
    expect(h.speaker.spoken).toHaveLength(0);
    expect(spokenOf(h.policy.events)).toEqual([expect.objectContaining({ outcome: 'dropped', move: 'react' })]);
    expect(h.interviewerLines()).toHaveLength(0);
  });

  it('Ordering 4: a reply that has not started when a new turn opens waits; a real new turn drops it before it is decided', async () => {
    const h = setupV3();
    const gate = defer<void>();
    let n = 0;
    h.ai.on('interviewerAct', async () => {
      n += 1;
      const mine = n;
      if (mine === 1) await gate.promise;
      return answered(interviewerAct({ reply: `Reply ${mine}.` }), { source: 'cloud' });
    });
    h.policy.onTurn((e) => ({ move: 'react', say: e.act?.reply ?? 'Okay.', words: 'brain' }));
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, text: 'Is that okay' });
    await goTo(h, 7.3);
    // The candidate goes on before the reply exists.
    h.speech.voiceOn();
    await words(h, 'and then');
    gate.resolve();
    await goTo(h, 8);
    expect(h.policy.count('turn')).toBe(1);
    expect(h.speaker.spoken).toHaveLength(0);
    await words(h, 'I return dp of amount');
    h.speech.voiceOff();
    await goTo(h, 15);
    const spoken = spokenOf(h.policy.events);
    expect(spoken[0]).toMatchObject({ outcome: 'dropped', line: 'Reply 1.' });
    // Dropped BEFORE the next turn is decided.
    const droppedAt = h.policy.events.indexOf(spoken[0] as PolicyEvent);
    expect(h.policy.events.indexOf(h.policy.turns()[1] as PolicyEvent)).toBeGreaterThan(droppedAt);
    expect(h.speaker.texts()).toEqual(['Reply 2.']);
  });

  it('Ordering 4: a new turn of only filler is a turn like any other: the waiting reply is dropped and the model reads both', async () => {
    const h = setupV3();
    const gate = defer<void>();
    let n = 0;
    h.ai.on('interviewerAct', async () => {
      n += 1;
      const mine = n;
      if (mine === 1) await gate.promise;
      return answered(interviewerAct({ reply: `Reply ${mine}.` }), { source: 'cloud' });
    });
    h.policy.onTurn((e) => ({ move: 'react', say: e.act?.reply ?? null, words: 'brain' }));
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, text: 'how many coins' });
    await goTo(h, 7.3);
    h.speech.voiceOn();
    await words(h, 'um');
    gate.resolve();
    await goTo(h, 7.6);
    // Held while the new turn is open.
    expect(h.speaker.spoken).toHaveLength(0);
    h.speech.voiceOff();
    await goTo(h, 15);
    expect(h.ai.callsOf('interviewerAct')[1]?.input.turn).toBe('how many coins um');
    expect(spokenOf(h.policy.events)[0]).toMatchObject({ outcome: 'dropped', line: 'Reply 1.' });
    expect(h.speaker.texts()).toEqual(['Reply 2.']);
    expect(candidateLines(h)).toHaveLength(2);
    // The model's words reach the transcript as such.
    expect(h.view().lines.find((l) => l.who === 'interviewer')).toMatchObject({ words: 'brain', source: 'cloud' });
  });
});

describe('v0.3 ordering: playback, dispose and the record', () => {
  it('Ordering 2: no floor close while a line plays the reply; spoken counts from the end of playback', async () => {
    const h = setupV3();
    h.speaker.auto = false;
    h.policy.onTurn({ move: 'react', say: 'Okay. What would the complexity be?' });
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, text: 'Is that okay' });
    await goTo(h, 9);
    h.speaker.finish();
    await h.settle();
    const spoken = spokenOf(h.policy.events);
    expect(spoken[0]).toMatchObject({ outcome: 'played', at: 9 });
  });

  it('Ordering 7: dispose aborts the hearing call; late answers are ignored', async () => {
    const h = setupV3();
    const late = defer<void>();
    h.engine.gate = late.promise;
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, text: 'Is that okay' });
    await goTo(h, 7.4);
    const signals = h.engine.calls.map((c) => c.opts?.signal).filter((s): s is AbortSignal => s !== undefined);
    expect(signals.length).toBeGreaterThan(0);
    h.actions.dispose();
    expect(signals.every((s) => s.aborted)).toBe(true);
    late.resolve();
    await h.settle();
    expect(h.policy.count('turn')).toBe(0);
    expect(h.ai.callsOf('interviewerAct')).toHaveLength(0);
  });

  it('the record keeps the line fields of the turn path', async () => {
    const h = setupV3();
    h.policy.on('endPressed', { effects: ['finish'] });
    await h.start();
    for (const i of [0, 1, 2]) await speak(h, segment(i));
    await goTo(h, 45);
    h.actions.end();
    await h.settle();
    const record = h.persisted.at(-1);
    expect(record?.lines.find((l) => l.who === 'you')).toMatchObject({ stage: 'heard', heardBy: 'on_device', lang: 'en', open: false });
  });

  it('the view: interviewer and turnOpen; the Nano hearing session is prepared at Start with the problem and its words', async () => {
    const h = setupV3();
    await h.start();
    expect(h.view()).toMatchObject({ turnOpen: false, interviewer: { thinking: false } });
    expect(h.ai.prepared).toHaveLength(1);
    expect(h.ai.prepared[0]).toMatchObject({ title: h.deps.problem.title, statement: h.deps.problem.statement });
    expect(h.ai.prepared[0]?.vocabulary).toEqual(expect.arrayContaining(['coins', 'amount']));
    h.speech.voiceOn();
    await h.settle();
    expect(h.view().turnOpen).toBe(true);
  });

  it('the Whisper engine needs no hearing session: nothing is prepared', async () => {
    const h = setupV3({ speechEngine: 'whisper' });
    await h.start();
    expect(h.ai.prepared).toEqual([]);
  });
});
