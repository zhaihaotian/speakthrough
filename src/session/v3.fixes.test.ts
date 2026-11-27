// The turn path: cases from the iteration-2 review (dispose during the model call, an engine that is
// not ready, a reply passing an unprompted line, the coach gate, the judge the model is told about).

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { CODE_V1, JUDGE_V1 } from './fixtures/evidenceCoinChange';
import { hearingFailed } from './hearing';
import { answered, defer } from './testkit/fakes';
import { candidateLines, goTo, interviewerAct, setupV3, speak, talk } from './testkit/v3';

type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;
const spokenOf = (events: PolicyEvent[]): Spoken[] => events.filter((e): e is Spoken => e.kind === 'spoken');
const ASK_APPROACH = 'Before you code, can you walk me through your approach?';
const TWELVE = 'There are at most twelve coin values.';

describe('review fixes: the interviewer model call', () => {
  it('Ordering 7: dispose during the model call aborts it, and no turn is dispatched', async () => {
    const h = setupV3();
    const signals: AbortSignal[] = [];
    const late = defer<void>();
    h.ai.on('interviewerAct', async (_input, opts) => {
      if (opts?.signal) signals.push(opts.signal);
      await late.promise;
      return answered(interviewerAct({ reply: TWELVE }), { source: 'cloud' });
    });
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, text: 'Is that okay' });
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
  it('an engine that is not ready is never switched off or replaced: each turn says so plainly and is dropped', async () => {
    const h = setupV3();
    h.engine.misses = Array.from({ length: 40 }, () => 'unavailable' as const);
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, text: 'Is that okay' });
    await goTo(h, 12);
    const calls = h.ai.callsOf('hearTurn').length;
    await speak(h, { startedAt: 20, endedAt: 21, text: 'What do you mean' });
    await goTo(h, 30);
    expect(h.ai.callsOf('hearTurn').length).toBeGreaterThan(calls);
    expect(h.systemLines()).toEqual([hearingFailed('nano'), hearingFailed('nano')]);
    expect(h.policy.count('turn')).toBe(0);
  });
});

describe('review fixes: the outbox and the pipeline', () => {
  it('Ordering 4: a reply to the candidate passes an unprompted line still waiting for quiet', async () => {
    const h = setupV3();
    h.policy.on('codeChanged', { move: 'react', say: ASK_APPROACH, unprompted: true });
    h.policy.onTurn({ move: 'react', say: TWELVE });
    await h.start();
    await goTo(h, 10);
    await talk(h, h.engine, 'how many', 400);
    h.speech.voiceOn();
    await goTo(h, 11);
    h.actions.setCode('def coin_change(coins, amount):\n    dp = [0] * (amount + 1)\n');
    await talk(h, h.engine, 'coins can there be?', 250);
    await goTo(h, 25);
    expect(h.speaker.texts()).toEqual([TWELVE, ASK_APPROACH]);
    expect(spokenOf(h.policy.events).map((s) => [s.line, s.outcome])).toEqual([[TWELVE, 'played'], [ASK_APPROACH, 'played']]);
  });

  it('the model is told about the judge the policy knows, not one held behind the turn', async () => {
    const h = setupV3();
    h.runner.judgeOutcomes = [JUDGE_V1];
    h.runner.judgeGate = defer<void>();
    h.policy.on('doneButton', { move: 'silent', effects: ['judge'] });
    const actGate = defer<void>();
    const facts: string[][] = [];
    h.ai.on('interviewerAct', async (input) => {
      facts.push(input.facts);
      if (input.turn === 'Is that okay') await actGate.promise;
      return interviewerAct({ reply: '' , addressed: false });
    });
    await h.start();
    await goTo(h, 10);
    h.actions.setCode(CODE_V1);
    await goTo(h, 11);
    h.actions.done();
    await speak(h, { startedAt: 12, endedAt: 13, text: 'Is that okay' });
    await goTo(h, 16);
    // The judge answers while the turn is being decided: its 'judged' is held.
    h.runner.judgeGate.resolve();
    await goTo(h, 16.5);
    expect(h.policy.count('judged')).toBe(0);
    actGate.resolve();
    await goTo(h, 17);
    const kinds = h.policy.kinds().filter((k) => k === 'turn' || k === 'judged');
    expect(kinds).toEqual(['turn', 'judged']);
    expect(facts[0]?.join(' ')).toMatch(/Hidden tests: not run yet/);
    // The next turn knows the judge (the scripted policy keeps the same lastJudge view).
    h.policy.state = { ...h.policy.state, lastJudge: { version: 1, at: 16, summary: { passed: 0, total: 15, allPassed: false, tooSlow: false, error: null, shortestFail: null } } };
    h.actions.say('What do you mean');
    await goTo(h, 20);
    expect(facts.at(-1)?.join(' ')).toMatch(/Hidden tests \(code version 1\): passed 0 of 15\./);
    expect(facts.at(-1)?.join(' ')).not.toMatch(/changed since/);
  });
});

describe('review fixes: the coach gate', () => {
  it('A22 (session part): no live tip on a Chinese turn of 6 words or more', async () => {
    const h = setupV3();
    h.ai.on('polishEnglish', () => ({ said: 'x', better: 'y', why: null }));
    h.ai.on('howToSay', () => ({ say: 'I would use an array to record the fewest coins for each amount.', alts: [] }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 14, text: '我会 用 一个 数组 记录 每个 金额 的 最少 硬币数' });
    await goTo(h, 20);
    expect(candidateLines(h)[0]).toMatchObject({ lang: 'zh' });
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(0);
  });
});
