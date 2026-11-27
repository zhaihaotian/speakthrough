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

const ACT_INPUT = {
  notes: { secret: 'the hidden notes of the problem' },
  facts: ['Time left: 30 minutes.'],
  code: 'def f(): pass',
  transcript: [],
  earlier: 0,
  turn: 'Yeah, I think I finished. Let me run it first.',
  note: null,
};

describe('the dev trace of model calls', () => {
  it('records what the interviewer was asked and what it said, and hands the same result on', async () => {
    const result = {
      value: { reply: 'Sure, go ahead and run it.', addressed: true, action: 'none', hintLevel: null, followUpId: null, covered: ['verify'], approachQuality: 'optimal' },
      source: 'cloud', model: 'gemini-x', latencyMs: 900, task: 'interviewerAct',
    };
    let t = 1000;
    const ai = clientWith(async () => {
      t += 900;
      return result;
    });
    const storage = memoryStorage();
    const trace = installDevTrace(ai, { now: () => t, storage });
    const got = await ai.run('interviewerAct', ACT_INPUT as never);

    expect(got).toBe(result);
    const [entry] = trace.entries();
    expect(entry).toMatchObject({
      task: 'interviewerAct', ms: 900, source: 'cloud', model: 'gemini-x',
      in: { turn: 'Yeah, I think I finished. Let me run it first.', note: null },
      out: { reply: 'Sure, go ahead and run it.', action: 'none', covered: ['verify'] },
    });
    // The record explains replies; it does not copy the problem's notes or the code.
    expect(JSON.stringify(entry)).not.toContain('hidden notes');
    expect(JSON.stringify(entry)).not.toContain('def f()');
    expect(JSON.parse(storage.data.get(TRACE_KEY) ?? '[]')).toHaveLength(1);
  });

  it('records a hearing miss with its engine and reason and throws the same error', async () => {
    const miss = Object.assign(new Error('hearTurn missed on whisper (timeout)'), { name: 'AiMissError', engine: 'whisper', reason: 'timeout' });
    const ai = clientWith(async () => {
      throw miss;
    });
    const trace = installDevTrace(ai, { storage: null });
    await expect(ai.run('hearTurn', { engine: 'whisper', purpose: 'turn', durationMs: 4000 } as never, { deadlineMs: 2500 })).rejects.toBe(miss);
    expect(trace.entries()[0]).toMatchObject({ in: { engine: 'whisper', purpose: 'turn', deadlineMs: 2500 } });
    expect(trace.entries()[0]?.error).toContain('AiMissError: whisper: timeout');
  });

  it('is installed once per client, keeps the last 400 calls and survives a reload', async () => {
    let calls = 0;
    const ai = clientWith(async () => {
      calls += 1;
      return { value: `answer ${calls}`, source: 'on_device', latencyMs: 1, task: 'polishEnglish' };
    });
    const storage = memoryStorage();
    const trace = installDevTrace(ai, { storage });
    expect(installDevTrace(ai, { storage })).toBe(trace);
    for (let i = 0; i < 405; i++) await ai.run('polishEnglish', { utterance: 'x' });
    expect(calls).toBe(405);
    expect(trace.entries()).toHaveLength(400);
    expect(trace.entries()[399]?.out).toEqual({ text: 'answer 405' });

    // A reload: a new client, the same tab storage.
    const again = installDevTrace(clientWith(async () => ({ value: 'y', source: 'on_device', latencyMs: 1, task: 'polishEnglish' })), { storage });
    expect(again.entries()).toHaveLength(400);
    again.clear();
    expect(again.entries()).toHaveLength(0);
    expect(storage.data.has(TRACE_KEY)).toBe(false);
  });

  it('never breaks a call when the storage is full or an input has an unknown shape', async () => {
    const ai = clientWith(async () => ({ value: null, source: 'cloud', latencyMs: 0, task: 'interviewerAct' }));
    const storage = { getItem: () => 'not json', setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
    const trace = installDevTrace(ai, { storage });
    await expect(ai.run('interviewerAct', null as never)).resolves.toMatchObject({ source: 'cloud' });
    expect(trace.entries()).toHaveLength(1);
  });
});
