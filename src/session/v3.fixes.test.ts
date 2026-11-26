// v0.3 session: cases from the iteration-2 review (engine retry from 'rules', hearing after an
// aborted speculative attempt, a reply passing an unprompted line, the pipeline after an exception,
// howToSay and the outbox, the coach gate after the brain, late finals, the hold card, judged code).

import { describe, expect, it } from 'vitest';
import { AiAbortedError, AiMissError, DEFAULT_ROUTING } from '@/contracts';
import type { BrainVerdict, PolicyEvent } from '@/contracts';
import { CODE_V1, EVIDENCE_ZH_HOLD, JUDGE_V1, scriptedBrainTurn } from './fixtures/evidenceCoinChange';
import { answered, defer } from './testkit/fakes';
import { candidateLines, goTo, setupV3, speak } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const spokenOf = (events: PolicyEvent[]): Spoken[] => events.filter((e): e is Spoken => e.kind === 'spoken');
const ASK_APPROACH = 'Before you code, can you walk me through your approach?';
const TWELVE = 'There are at most twelve coin values.';
const LONG = 'So I will keep an array where each entry holds the fewest coins for that amount';
const NOT_CAUGHT = /did not catch that/;

/** The fixture's scripted verdict for segment 2 (a question and its reply), with the test's words. */
function verdict(heard: string, say = TWELVE): BrainVerdict {
  const scripted = scriptedBrainTurn(2);
  if (!scripted) throw new Error('the fixture has no scripted brain turn for segment 2');
  return { ...scripted.verdict, heard, say };
}

describe('review fixes: the brain engine', () => {
  it('A20 (session part): hybrid without Nano: after two cloud misses the engine is "rules", and the cloud is still tried again after 60 s', async () => {
    const h = setupV3('R', { onDevice: 'unavailable' });
    // Wave 10, decision 3: with no device, a turn whose words could be said tries the cloud even
    // while it is off (layer 1 may not word the reply). Only a turn the brief keeps silent waits for
    // the retry time: the turn at 40 s is one.
    const SILENT_TURN = 'Can the amount be zero?';
    h.policy.briefPatch = (request) => (request.turn.text === SILENT_TURN
      ? { callBrain: true, mustReply: false, maySpeak: false, addressed: false }
      : { callBrain: true, mustReply: false, maySpeak: true, addressed: false });
    let cloudUp = false;
    h.ai.on('interviewerTurn', (input, opts) => {
      if (!cloudUp) throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline');
      expect(opts?.engines).toEqual(['cloud']);
      return answered(verdict(input.turn.heard), { source: 'cloud' });
    });
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: 'Is that okay' });
    await goTo(h, 16);
    await speak(h, { startedAt: 20, endedAt: 21, draft: 'What do you mean' });
    await goTo(h, 26);
    expect(h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { from: 'cloud', to: 'rules', reason: 'misses' } });
    // Before 60 s: no call on 'rules'.
    await speak(h, { startedAt: 40, endedAt: 41, draft: 'Can the amount be zero?' });
    await goTo(h, 46);
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(2);
    cloudUp = true;
    await speak(h, { startedAt: 100, endedAt: 101, draft: 'Is that right?' });
    await goTo(h, 106);
    expect(h.ai.callsOf('interviewerTurn').map((c) => c.opts?.engines)).toEqual([['cloud'], ['cloud'], ['cloud']]);
    expect(turnsOf(h.policy.events).at(-1)?.brain?.engine).toBe('cloud');
    expect(h.view().interviewer).toMatchObject({ engine: 'cloud', lastSwitch: { from: 'rules', to: 'cloud', reason: 'back' } });
  });

  it('privacy: a brain call cut off by End still has its row (the request had left)', async () => {
    const h = setupV3('R');
    h.policy.briefPatch = { callBrain: true };
    const signals: AbortSignal[] = [];
    h.ai.on('interviewerTurn', async (_input, opts) => {
      if (opts?.signal) signals.push(opts.signal);
      await new Promise<void>((_resolve, reject) => {
        opts?.signal?.addEventListener('abort', () => reject(new AiAbortedError('interviewerTurn')));
      });
      throw new Error('unreachable');
    });
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, draft: 'Is that okay' });
    await goTo(h, 8);
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(1);
    // End twice: straight to the report while the brain call is out.
    h.actions.end();
    h.actions.end();
    await goTo(h, 14);
    expect(h.policy.count('turn')).toBe(0);
    expect(h.view().privacyLog.filter((e) => e.what === 'Interviewer turn').map((e) => e.where)).toEqual(['cloud']);
  });

  it('Ordering 7: dispose during the brain call aborts it, and no turn is dispatched', async () => {
    const h = setupV3('R');
    h.policy.briefPatch = { callBrain: true };
    const signals: AbortSignal[] = [];
    const late = defer<void>();
    h.ai.on('interviewerTurn', async (input, opts) => {
      if (opts?.signal) signals.push(opts.signal);
      await late.promise;
      return answered(verdict(input.turn.heard), { source: 'cloud' });
    });
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, draft: 'Is that okay' });
    await goTo(h, 8);
    expect(signals).toHaveLength(1);
    h.actions.dispose();
    expect(signals[0]?.aborted).toBe(true);
    late.resolve();
    await h.settle();
    expect(h.policy.count('turn')).toBe(0);
    expect(h.speaker.spoken).toHaveLength(0);
  });
});

describe('review fixes: hearing', () => {
  it('A28: after a speculative attempt aborted by new voice, Ask 5 s later still hears the turn', async () => {
    const h = setupV3('S');
    let n = 0;
    h.ai.on('hearTurn', async (_input, opts) => {
      n += 1;
      if (n === 1) {
        await new Promise<void>((_resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => reject(new AiAbortedError('hearTurn')));
        });
      }
      return answered({ text: 'so the dp array has amount plus one entries and we fill it in', lang: 'en', original: null }, { source: 'on_device' });
    });
    await h.start();
    await goTo(h, 5);
    h.speech.voiceOn();
    h.speech.segment('so the dp array has');
    await goTo(h, 6);
    h.speech.voiceOff();
    await goTo(h, 6.8);
    expect(n).toBe(1);
    h.speech.voiceOn();
    await goTo(h, 7);
    h.speech.segment('amount plus one entries and we fill it');
    await goTo(h, 12);
    h.actions.ask();
    await goTo(h, 14);
    h.speech.voiceOff();
    expect(n).toBe(2);
    const [turn] = turnsOf(h.policy.events);
    expect(turn?.turn.text).toBe('so the dp array has amount plus one entries and we fill it in');
    const second = h.ai.callsOf('hearTurn')[1]?.opts;
    expect(second?.speculative).not.toBe(true);
    // The whole budget, not what was left after the aborted attempt (which would be nothing).
    expect(second?.deadlineMs).toBeGreaterThan(DEFAULT_ROUTING.hearing.deadlineMs - 100);
  });

  it('a hearTurn miss "unavailable" turns hearing off for the rest of the interview', async () => {
    const h = setupV3('S');
    h.ai.on('hearTurn', () => { throw new AiMissError('hearTurn', 'device', 'unavailable', 'no audio input'); });
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, draft: 'Is that okay' });
    await goTo(h, 12);
    const calls = h.ai.callsOf('hearTurn').length;
    expect(calls).toBe(1);
    await speak(h, { startedAt: 20, endedAt: 21, draft: 'What do you mean' });
    await goTo(h, 30);
    expect(h.ai.callsOf('hearTurn')).toHaveLength(calls);
    expect(turnsOf(h.policy.events).map((t) => t.turn.text)).toEqual(['Is that okay', 'What do you mean']);
  });
});

describe('review fixes: the outbox and the pipeline', () => {
  it.each(['S', 'R'] as const)('Ordering 4: a reply to the candidate passes an unprompted line still waiting for quiet (%s)', async (track) => {
    const h = setupV3(track);
    h.policy.on('codeChanged', { move: 'askApproachFirst', say: ASK_APPROACH, unprompted: true });
    h.policy.onTurn({ move: 'answer', say: TWELVE });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    h.speech.interim('how many');
    await goTo(h, 11);
    h.actions.setCode('def coin_change(coins, amount):\n    dp = [0] * (amount + 1)\n');
    await goTo(h, 12);
    h.speech.segment('how many coins can there be?');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, 25);
    expect(h.speaker.texts()).toEqual([TWELVE, ASK_APPROACH]);
    expect(spokenOf(h.policy.events).map((s) => [s.line, s.outcome])).toEqual([[TWELVE, 'played'], [ASK_APPROACH, 'played']]);
  });

  it('Ordering 4: a howToSay turn does not drop a waiting reply; the reply plays after it', async () => {
    const h = setupV3('R');
    h.policy.briefPatch = { callBrain: true };
    const gate = defer<void>();
    h.ai.on('interviewerTurn', async (input) => {
      await gate.promise;
      return answered(verdict(input.turn.heard), { source: 'cloud' });
    });
    h.ai.on('classifyUtterance', (input) => answered({
      category: /how do you say/.test(input.utterance) ? 'howToSay' : 'question', also: [], time: null, space: null, edgeIds: [],
    }, { source: 'rule' }));
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? null, words: 'brain' }));
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, draft: 'how many coins can there be?' });
    await goTo(h, 7.3);
    h.speech.voiceOn();
    h.speech.interim('how do you say');
    gate.resolve();
    await goTo(h, 8);
    h.speech.segment('how do you say dynamic programming in English');
    h.speech.voiceOff();
    await goTo(h, 16);
    expect(h.policy.count('turn')).toBe(1);
    expect(h.speaker.texts()).toEqual([TWELVE]);
    expect(spokenOf(h.policy.events)).toEqual([expect.objectContaining({ outcome: 'played', line: TWELVE })]);
    expect(candidateLines(h).at(-1)).toMatchObject({ tag: 'English help' });
  });

  it('Ordering 2: an exception before the turn reaches the queue still gives the floor back and releases held results', async () => {
    const h = setupV3('S');
    await h.start();
    await goTo(h, 5);
    h.speech.voiceOn();
    h.speech.interim('so the base case is');
    await goTo(h, 5.3);
    // The next routing read (the hearing budget at the close) breaks once.
    const routing = h.deps.routing;
    let broken = false;
    h.deps.routing = () => {
      if (!broken) {
        broken = true;
        throw new Error('broken routing');
      }
      return routing();
    };
    h.actions.ask();
    await h.settle();
    h.deps.routing = routing;
    expect(broken).toBe(true);
    h.speech.voiceOff();
    await goTo(h, 8);
    expect(h.policy.count('turn')).toBe(0);
    const floors = h.policy.events.filter((e): e is Extract<PolicyEvent, { kind: 'floor' }> => e.kind === 'floor');
    expect(floors.at(-1)?.open).toBe(false);
    // The pipeline works on: the next turn is answered.
    h.policy.onTurn({ move: 'answer', say: TWELVE });
    h.actions.say('Can the amount be zero?');
    await goTo(h, 12);
    expect(h.policy.count('turn')).toBe(1);
    expect(h.speaker.texts()).toEqual([TWELVE]);
  });

  it('code facts compare against the judge the policy was told about, not one held behind the turn', async () => {
    const h = setupV3('R');
    h.runner.judgeOutcomes = [JUDGE_V1];
    h.runner.judgeGate = defer<void>();
    h.policy.on('doneButton', { move: 'silent', effects: ['judge'] });
    const classifyGate = defer<void>();
    h.ai.on('classifyUtterance', async (input) => {
      if (input.utterance === 'Is that okay') await classifyGate.promise;
      return answered({ category: 'checkIdea', also: [], time: null, space: null, edgeIds: [] }, { source: 'rule' });
    });
    await h.start();
    await goTo(h, 10);
    h.actions.setCode(CODE_V1);
    await goTo(h, 11);
    h.actions.done();
    await speak(h, { startedAt: 12, endedAt: 13, draft: 'Is that okay' });
    await goTo(h, 16);
    // The judge answers while the turn is being decided: its 'judged' is held.
    h.runner.judgeGate.resolve();
    await goTo(h, 16.5);
    expect(h.policy.count('judged')).toBe(0);
    classifyGate.resolve();
    await goTo(h, 17);
    const kinds = h.policy.kinds().filter((k) => k === 'turn' || k === 'judged');
    expect(kinds).toEqual(['turn', 'judged']);
    expect(turnsOf(h.policy.events)[0]?.facts.changedSinceJudge).toBe(true);
    // The next turn knows the judge.
    h.actions.say('What do you mean');
    await goTo(h, 20);
    expect(turnsOf(h.policy.events)[1]?.facts.changedSinceJudge).toBe(false);
  });
});

describe('review fixes: the coach gate and late finals', () => {
  it('A22 (session part): without hearing, the tip waits for the brain: no tip when verdict.heard changed a word', async () => {
    const h = setupV3('R');
    h.policy.briefPatch = { callBrain: true };
    h.ai.on('polishEnglish', () => ({ said: 'x', better: 'y', why: null }));
    let repaired = `${LONG} too`;
    h.ai.on('interviewerTurn', () => answered(verdict(repaired, 'Okay.'), { source: 'cloud' }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 14, draft: LONG });
    await goTo(h, 20);
    expect(candidateLines(h)[0]).toMatchObject({ heardAs: LONG, stage: 'heard' });
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(0);
    // The same words from the brain: the tip reads the line.
    repaired = LONG;
    await speak(h, { startedAt: 30, endedAt: 34, draft: LONG });
    await goTo(h, 40);
    expect(h.ai.callsOf('polishEnglish').map((c) => c.input.utterance)).toEqual([LONG]);
  });

  it('A22 (session part): no live tip on a Chinese turn of 6 words or more', async () => {
    const h = setupV3('S');
    h.ai.on('polishEnglish', () => ({ said: 'x', better: 'y', why: null }));
    h.ai.on('hearTurn', () => answered({ text: LONG, lang: 'zh', original: '我会用一个数组记录每个金额的最少硬币数' }, { source: 'on_device' }));
    await h.start();
    // Wave 12, S4: a Chinese turn needs a draft of fewer than three Latin words (the en-US recogniser
    // wrote Han here); a long romanised draft would now stand as English.
    await speak(h, { startedAt: 10, endedAt: 14, draft: '我会 用 数组' });
    await goTo(h, 20);
    expect(candidateLines(h)[0]).toMatchObject({ text: LONG, lang: 'zh' });
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(0);
  });

  it('late final de-duplication: a late final landing in a turn the VAD just opened keeps only the new words', async () => {
    const h = setupV3('R');
    await h.start();
    await goTo(h, 5);
    h.speech.voiceOn();
    h.speech.interim('Is that okay');
    await goTo(h, 6);
    h.speech.voiceOff();
    await goTo(h, 8);
    expect(h.policy.count('turn')).toBe(1);
    // New voice opens a turn; then Chrome finalises the old words with the new ones after them.
    h.speech.voiceOn();
    await goTo(h, 8.5);
    h.speech.segment('Is that okay and then the base case');
    h.speech.voiceOff();
    await goTo(h, 15);
    expect(turnsOf(h.policy.events).map((t) => t.turn.text)).toEqual(['Is that okay', 'and then the base case']);
  });
});

describe('review fixes: the Chinese hold card', () => {
  const { sample } = EVIDENCE_ZH_HOLD;

  async function hold(h: ReturnType<typeof setupV3>): Promise<void> {
    await goTo(h, EVIDENCE_ZH_HOLD.startedAt);
    h.actions.zhBegin();
    await goTo(h, EVIDENCE_ZH_HOLD.endedAt);
    h.actions.zhEnd();
    await h.settle();
  }

  it('A3: with the recogniser\'s English and a hearing hit, the card ends on the heard English (no race)', async () => {
    const h = setupV3('S');
    h.zh.hold = { zh: sample.zh, en: 'recogniser english', clip: new Blob(['hold']), durationMs: 15_000 };
    const slow = defer<void>();
    h.ai.on('hearTurn', () => answered({ text: sample.en, lang: 'zh', original: sample.zh }, { source: 'on_device' }));
    h.ai.on('howToSay', async (input) => {
      if (input.english === 'recogniser english') await slow.promise;
      return { say: `natural: ${input.english}`, alts: [] };
    });
    await h.start();
    await hold(h);
    await goTo(h, 128);
    slow.resolve();
    await goTo(h, 129);
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: sample.zh, better: `natural: ${sample.en}` });
  });

  it('A3: an empty hold whose hearing misses says so in the transcript', async () => {
    const h = setupV3('S');
    h.zh.hold = { zh: '', en: null, clip: new Blob(['hold']), durationMs: 15_000 };
    h.ai.on('hearTurn', () => { throw new AiMissError('hearTurn', 'device', 'timeout', 'deadline'); });
    await h.start();
    await hold(h);
    await goTo(h, 130);
    expect(h.view().tips.filter((t) => t.kind === 'howto')).toHaveLength(0);
    expect(h.systemLines().some((l) => NOT_CAUGHT.test(l))).toBe(true);
  });
});
