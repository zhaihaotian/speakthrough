// v0.3 session: the order of turns, replies, 'spoken', 'judged' and the floor (session.md, Ordering).

import { describe, expect, it } from 'vitest';
import { AiAbortedError } from '@/contracts';
import type { BrainVerdict, PolicyEvent } from '@/contracts';
import { CODE_V1, CODE_V2, EVIDENCE_DONE_BUTTON_AT, JUDGE_V1, JUDGE_V2, scriptedBrainTurn } from './fixtures/evidenceCoinChange';
import { answered, defer } from './testkit/fakes';
import { candidateLines, goTo, segment, setupV3, speak } from './testkit/v3';
import { summarizeJudge } from './versions';

type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;
const spokenOf = (events: PolicyEvent[]): Spoken[] => events.filter((e): e is Spoken => e.kind === 'spoken');
const ASK_APPROACH = 'Before you code, can you walk me through your approach?';

/** The fixture's scripted verdict for segment 2 (a question and its reply), with the test's words. */
function verdict(heard: string, say: string): BrainVerdict {
  const scripted = scriptedBrainTurn(2);
  if (!scripted) throw new Error('the fixture has no scripted brain turn for segment 2');
  return { ...scripted.verdict, heard, say };
}

describe.each(['S', 'R'] as const)('v0.3 ordering, track %s', (track) => {
  it(`A9 (session part): the judged event carries summarizeJudge(result, judged code) and waits for the turn in flight (${track})`, async () => {
    const h = setupV3(track);
    h.runner.judgeOutcomes = [JUDGE_V1];
    h.policy.on('doneButton', { move: 'silent', effects: ['judge'] });
    const brainGate = defer<void>();
    h.policy.briefPatch = { callBrain: true };
    h.ai.on('interviewerTurn', async (input) => {
      await brainGate.promise;
      return answered(verdict(input.turn.heard, 'Sure, go ahead and run it.'), { source: 'cloud' });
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
    // The turn closes at 377.5 (2.5 s after a complete sentence); its brain is out when the judge answers.
    await goTo(h, EVIDENCE_DONE_BUTTON_AT + 0.7);
    expect(h.policy.briefs).toHaveLength(1);
    h.runner.judgeGate.resolve();
    await goTo(h, EVIDENCE_DONE_BUTTON_AT + 1);
    expect(h.policy.count('judged')).toBe(0);
    brainGate.resolve();
    await goTo(h, EVIDENCE_DONE_BUTTON_AT + 1.5);
    const kinds = h.policy.kinds().filter((k) => k === 'turn' || k === 'judged' || k === 'floor' || k === 'doneButton');
    expect(kinds.slice(-4)).toEqual(['doneButton', 'turn', 'judged', 'floor']);
    const judged = h.policy.events.find((e) => e.kind === 'judged');
    expect(judged).toMatchObject({ kind: 'judged', version: 1, result: summarizeJudge(JUDGE_V1, CODE_V1) });
  });

  it(`A14 (session part): the second judge carries V2's summary with V2's code (${track})`, async () => {
    const h = setupV3(track);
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

  it(`A4 (session part): an unprompted line decided while a turn is open is not said while it is open, only after the close and 2.5 s of quiet (${track})`, async () => {
    const h = setupV3(track);
    h.policy.on('codeChanged', { move: 'askApproachFirst', say: ASK_APPROACH, unprompted: true });
    await h.start();
    const seg19 = segment(19);
    await goTo(h, seg19.startedAt);
    h.speech.voiceOn();
    h.speech.interim('And the');
    // Code arrives at 174 while the turn 19-21 is open.
    await goTo(h, 174);
    h.actions.setCode('def coin_change(coins, amount):\n    dp = [0] * (amount + 1)\n');
    await goTo(h, seg19.endedAt);
    h.speech.segment(seg19.draft);
    h.speech.interim('');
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
    expect(spoken[0]).toMatchObject({ move: 'askApproachFirst', line: ASK_APPROACH, outcome: 'played' });
    // Played after the close and after 2.5 s of quiet since the last voiced moment (182 s).
    expect(spoken[0]?.at).toBeGreaterThanOrEqual(Math.max(closedAt, 182 + 2.5));
  });

  it(`A17 (session part): an unprompted line is dropped when a turn opens first, and nothing is said while a turn is open (${track})`, async () => {
    const h = setupV3(track);
    h.policy.on('tick', { move: 'checkIn', say: 'Want to talk me through where you are?', unprompted: true }, { once: true });
    await h.start();
    // The tick at 1 s decides the line; the candidate starts talking before 2.5 s of quiet.
    await goTo(h, 1.2);
    h.speech.voiceOn();
    h.speech.interim('so');
    await goTo(h, 2);
    h.speech.segment('so the dp array');
    h.speech.voiceOff();
    await goTo(h, 12);
    expect(h.speaker.spoken).toHaveLength(0);
    expect(spokenOf(h.policy.events)).toEqual([expect.objectContaining({ outcome: 'dropped', move: 'checkIn' })]);
    expect(h.interviewerLines()).toHaveLength(0);
  });

  it(`Ordering 4: a reply that has not started when a new turn opens waits; a real new turn drops it before its brief (${track})`, async () => {
    const h = setupV3(track);
    h.policy.briefPatch = { callBrain: true };
    const gate = defer<void>();
    let n = 0;
    h.ai.on('interviewerTurn', async (input) => {
      n += 1;
      if (n === 1) await gate.promise;
      return answered(verdict(input.turn.heard, `Reply ${n}.`), { source: 'cloud' });
    });
    h.policy.onTurn((e) => ({ move: 'react', say: e.brain?.verdict.say ?? 'Okay.', words: 'brain' }));
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, draft: 'Is that okay' });
    await goTo(h, 7.3);
    // The candidate goes on before the reply exists.
    h.speech.voiceOn();
    h.speech.interim('and then');
    gate.resolve();
    await goTo(h, 8);
    expect(h.policy.count('turn')).toBe(1);
    expect(h.speaker.spoken).toHaveLength(0);
    h.speech.segment('and then I return dp of amount');
    h.speech.voiceOff();
    await goTo(h, 14);
    const spoken = spokenOf(h.policy.events);
    expect(spoken[0]).toMatchObject({ outcome: 'dropped', line: 'Reply 1.' });
    // Dropped BEFORE the next turn's brief.
    const droppedAt = h.policy.events.indexOf(spoken[0] as PolicyEvent);
    expect(h.policy.briefAtEvent[1]).toBeGreaterThan(droppedAt);
    expect(h.speaker.texts()).toEqual(['Reply 2.']);
  });

  it(`Ordering 4: when the new turn is filler the waiting reply plays (${track})`, async () => {
    const h = setupV3(track);
    h.policy.briefPatch = { callBrain: true };
    const gate = defer<void>();
    h.ai.on('interviewerTurn', async (input) => {
      await gate.promise;
      return answered(verdict(input.turn.heard, 'There are at most twelve coin values.'), { source: 'cloud' });
    });
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? null, words: 'brain' }));
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, draft: 'how many coins' });
    await goTo(h, 7.3);
    h.speech.voiceOn();
    h.speech.interim('um');
    gate.resolve();
    await goTo(h, 7.6);
    h.speech.segment('um');
    h.speech.voiceOff();
    await goTo(h, 9);
    expect(h.speaker.spoken).toHaveLength(0);
    await goTo(h, 13);
    expect(h.speaker.texts()).toEqual(['There are at most twelve coin values.']);
    expect(spokenOf(h.policy.events)).toEqual([expect.objectContaining({ outcome: 'played' })]);
    expect(candidateLines(h)).toHaveLength(1);
    // Brain words reach the transcript as such.
    expect(h.view().lines.find((l) => l.who === 'interviewer')).toMatchObject({ words: 'brain', source: 'cloud' });
  });
});

describe('v0.3 ordering: playback, dispose and the record', () => {
  it('Ordering 4: a line already playing is never dropped; talked over (headphones) it is "interrupted"', async () => {
    const h = setupV3('R', { headphones: true });
    h.speaker.auto = false;
    h.policy.onTurn({ move: 'react', say: 'That makes sense. What would the time and space complexity be?' });
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, draft: 'Is that okay' });
    await goTo(h, 7.4);
    expect(h.speaker.playing).toBe(true);
    h.speech.voiceOn();
    h.speech.interim('wait I think it is linear');
    await goTo(h, 8);
    expect(spokenOf(h.policy.events)).toEqual([expect.objectContaining({ outcome: 'interrupted' })]);
  });

  it('Ordering 2: no floor close while a line plays the reply; spoken counts from the end of playback', async () => {
    const h = setupV3('R');
    h.speaker.auto = false;
    h.policy.onTurn({ move: 'react', say: 'Okay. What would the complexity be?' });
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, draft: 'Is that okay' });
    await goTo(h, 9);
    h.speaker.finish();
    await h.settle();
    const spoken = spokenOf(h.policy.events);
    expect(spoken[0]).toMatchObject({ outcome: 'played', at: 9 });
  });

  it('Ordering 7: dispose aborts the hearing and brain calls; late answers are ignored', async () => {
    const h = setupV3('S');
    h.policy.briefPatch = { callBrain: true };
    const signals: AbortSignal[] = [];
    const late = defer<void>();
    h.ai.on('hearTurn', async (_input, opts) => {
      if (opts?.signal) signals.push(opts.signal);
      await late.promise;
      if (opts?.signal?.aborted) throw new AiAbortedError('hearTurn');
      return answered({ text: 'late words', lang: 'en', original: null }, { source: 'on_device' });
    });
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, draft: 'Is that okay' });
    await goTo(h, 7.4);
    expect(signals.length).toBeGreaterThan(0);
    h.actions.dispose();
    expect(signals.every((s) => s.aborted)).toBe(true);
    late.resolve();
    await h.settle();
    expect(h.policy.count('turn')).toBe(0);
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(0);
  });

  it('the record keeps interviewMode and the v0.3 line fields', async () => {
    const h = setupV3('S');
    h.policy.on('endPressed', { effects: ['finish'] });
    await h.start();
    for (const i of [0, 1, 2]) await speak(h, segment(i));
    await goTo(h, 45);
    h.actions.end();
    await h.settle();
    const record = h.persisted.at(-1);
    expect(record?.interviewMode).toBe('hybrid');
    expect(record?.lines.find((l) => l.who === 'you')).toMatchObject({ stage: 'heard', heardBy: 'on_device', lang: 'en', open: false });
  });

  it('the view: interviewer, turnOpen, zh readiness and the audio path; the iteration-1 path leaves them out', async () => {
    const h = setupV3('S');
    h.zh.ready = { state: 'downloading', fraction: 0.2 };
    await h.start();
    expect(h.zh.log).toContain('warmUp');
    expect(h.view()).toMatchObject({ turnOpen: false, interviewer: { mode: 'hybrid', engine: 'cloud' } });
    h.zh.setReadiness({ state: 'ready' });
    h.speech.setAudio({ capture: 'live', trackFed: true, punctuation: false, reason: null });
    h.speech.voiceOn();
    await h.settle();
    expect(h.view()).toMatchObject({ turnOpen: true, zh: { state: 'ready' }, audio: { capture: 'live' } });
    // The phrase list is the vocabulary of the problem and the code.
    expect(h.speech.phrases).toContain('coins');
    expect(h.speech.phrases).toContain('amount');
  });
});
