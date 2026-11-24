import { describe, expect, it } from 'vitest';
import type { AiClient } from '@/contracts';
import { installDevTrace, TRACE_KEY } from './devTrace';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

function clientWith(run: (task: string, input: unknown, opts?: unknown) => Promise<unknown>): AiClient {
  return { run } as unknown as AiClient;
}

const BRAIN_INPUT = {
  notes: { secret: 'the hidden notes of the problem' },
  code: 'def f(): pass',
  recent: [],
  turn: { draft: 'let me run it first', heard: 'Yeah, I think I finished. Let me run it first.', typed: true, lang: 'en' },
  brief: {
    phase: 'coding', mustReply: true, maySpeak: true, addressed: true, answersPending: false, mandatory: false,
    lastLine: 'Sounds good. Go ahead and code it.', pending: null, fallback: { move: 'ack', say: 'Sure, go ahead and run it.' },
    facts: ['a long fact'], covered: [], missing: [],
  },
};

describe('the dev trace of model calls', () => {
  it('records what the brain was asked and what it said, and hands the same result on', async () => {
    const result = {
      value: { kind: 'startCoding', also: [], act: 'silent', say: null, intent: null, answersPending: false, guardNote: null },
      source: 'cloud', model: 'gemini-x', latencyMs: 900, task: 'interviewerTurn',
    };
    let t = 1000;
    const ai = clientWith(async () => {
      t += 900;
      return result;
    });
    const storage = memoryStorage();
    const trace = installDevTrace(ai, { now: () => t, storage });
    const got = await ai.run('interviewerTurn', BRAIN_INPUT as never, { engines: ['cloud'], deadlineMs: 2800 });

    expect(got).toBe(result);
    const [entry] = trace.entries();
    expect(entry).toMatchObject({
      task: 'interviewerTurn', ms: 900, source: 'cloud', model: 'gemini-x',
      in: {
        engines: ['cloud'], deadlineMs: 2800,
        turn: { heard: 'Yeah, I think I finished. Let me run it first.', typed: true },
        brief: { phase: 'coding', mustReply: true, addressed: true, pending: null, fallback: { move: 'ack', say: 'Sure, go ahead and run it.' } },
      },
      out: { kind: 'startCoding', act: 'silent', say: null, answersPending: false },
    });
    // The record explains replies; it does not copy the problem's notes or the code.
    expect(JSON.stringify(entry)).not.toContain('hidden notes');
    expect(JSON.stringify(entry)).not.toContain('def f()');
    expect(JSON.parse(storage.data.get(TRACE_KEY) ?? '[]')).toHaveLength(1);
  });

  it('records a miss with its reason and throws the same error', async () => {
    const miss = Object.assign(new Error('interviewerTurn missed on cloud (timeout)'), { name: 'AiMissError', engine: 'cloud', reason: 'timeout' });
    const ai = clientWith(async () => {
      throw miss;
    });
    const trace = installDevTrace(ai, { storage: null });
    await expect(ai.run('interviewerTurn', BRAIN_INPUT as never)).rejects.toBe(miss);
    expect(trace.entries()[0]?.error).toContain('AiMissError: cloud: timeout');
  });

  it('records the rule classification of a turn', async () => {
    const ai = clientWith(async () => ({ value: { category: 'willRun', also: ['done'], time: null, space: null }, source: 'rule', latencyMs: 2, task: 'classifyUtterance' }));
    const trace = installDevTrace(ai, { storage: null });
    await ai.run('classifyUtterance', { utterance: 'let me run it first', pending: null, coding: true, recent: [], edgeCases: [] } as never, { ruleOnly: true });
    expect(trace.entries()[0]).toMatchObject({
      task: 'classifyUtterance', source: 'rule',
      in: { ruleOnly: true, utterance: 'let me run it first', pending: null, coding: true },
      out: { category: 'willRun', also: ['done'] },
    });
  });

  it('is installed once per client, keeps the last 400 calls and survives a reload', async () => {
    let calls = 0;
    const ai = clientWith(async () => {
      calls += 1;
      return { value: `answer ${calls}`, source: 'device', latencyMs: 1, task: 'coachEnglish' };
    });
    const storage = memoryStorage();
    const trace = installDevTrace(ai, { storage });
    expect(installDevTrace(ai, { storage })).toBe(trace);
    for (let i = 0; i < 405; i++) await ai.run('coachEnglish' as never, { text: 'x' } as never);
    expect(calls).toBe(405);
    expect(trace.entries()).toHaveLength(400);
    expect(trace.entries()[399]?.out).toEqual({ text: 'answer 405' });

    // A reload: a new client, the same tab storage.
    const again = installDevTrace(clientWith(async () => ({ value: 'y', source: 'device', latencyMs: 1, task: 'coachEnglish' })), { storage });
    expect(again.entries()).toHaveLength(400);
    again.clear();
    expect(again.entries()).toHaveLength(0);
    expect(storage.data.has(TRACE_KEY)).toBe(false);
  });

  it('never breaks a call when the storage is full or an input has an unknown shape', async () => {
    const ai = clientWith(async () => ({ value: null, source: 'rule', latencyMs: 0, task: 'interviewerTurn' }));
    const storage = { getItem: () => 'not json', setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
    const trace = installDevTrace(ai, { storage });
    await expect(ai.run('interviewerTurn', null as never)).resolves.toMatchObject({ source: 'rule' });
    expect(trace.entries()).toHaveLength(1);
  });
});
