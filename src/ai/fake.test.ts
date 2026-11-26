import { describe, expect, it } from 'vitest';
import { AiUnavailableError, CLOUD_ONLY_TASKS } from '@/contracts';
import { createFakeAiClient } from './fake';
import { PRIVATE_INPUTS, PRIVATE_TASK_NAMES, SPOKEN_TEXT_INPUTS, SPOKEN_TEXT_TASK_NAMES, recordingMeter } from './testing';

describe('createFakeAiClient', () => {
  it('answers every private and spoken-text task by rule, with source "rule" and one telemetry record each', async () => {
    const meter = recordingMeter();
    const client = createFakeAiClient({ meter, sessionClock: () => 42 });
    const inputs = { ...PRIVATE_INPUTS, ...SPOKEN_TEXT_INPUTS };
    const names = [...PRIVATE_TASK_NAMES, ...SPOKEN_TEXT_TASK_NAMES];
    for (const task of names) {
      const result = await client.run(task, inputs[task] as never);
      expect(result, task).toMatchObject({ source: 'rule', task });
      expect(result.value, task).toBeDefined();
      expect(result.model).toBeUndefined();
    }
    expect(meter.records.map((r) => r.task).sort()).toEqual([...names].sort());
    expect(meter.records.every((r) => r.source === 'rule' && r.ok && r.t === 42)).toBe(true);
  });

  it('wave 12: returns no coaching (an empty list, by rule)', async () => {
    const client = createFakeAiClient({ meter: recordingMeter(), sessionClock: () => 0 });
    await expect(client.run('coachTurns', PRIVATE_INPUTS.coachTurns)).resolves.toMatchObject({ source: 'rule', value: { items: [] } });
    await expect(client.run('coachTurns', PRIVATE_INPUTS.coachTurns, { consented: true })).resolves.toMatchObject({ source: 'rule', value: { items: [] } });
  });

  it('uses the prefilter when the answer is certain', async () => {
    const client = createFakeAiClient({ meter: recordingMeter(), sessionClock: () => 0 });
    const done = await client.run('classifyUtterance', { utterance: "I think I'm done.", recent: [], pending: null, coding: true, edgeCases: [] });
    expect(done.value.category).toBe('done');
    const time = await client.run('answerClarification', { question: 'how much time do we have left', recent: [], statement: '', examples: [], facts: [], avoid: [], secLeft: 600 });
    expect(time.value.answer).toBe('We have about 10 minutes left.');
    const reply = await client.run('interviewerReply', { move: 'goAhead', canonical: 'Sounds good. Go ahead and code it.', recent: [], strictness: 'strict' });
    expect(reply.value.text).toBe('Sounds good. Go ahead and code it.');
  });

  it('cloud-only tasks reject with AiUnavailableError, like the real client offline', async () => {
    const meter = recordingMeter();
    const client = createFakeAiClient({ meter, sessionClock: () => 0 });
    await expect(client.run('reviewCode', { statement: '', entry: '', code: '', approaches: [] })).rejects.toBeInstanceOf(AiUnavailableError);
    await expect(client.run('generateProblem', { topic: 'x' })).rejects.toBeInstanceOf(AiUnavailableError);
    await expect(client.run('speak', { text: 'Hi.' })).rejects.toBeInstanceOf(AiUnavailableError);
    expect(meter.records.map((r) => [r.task, r.source, r.ok])).toEqual([['reviewCode', 'rule', false], ['generateProblem', 'rule', false], ['speak', 'rule', false]]);
    expect(CLOUD_ONLY_TASKS).toContain('reviewCode');
  });

  it('speakStream throws AiUnavailableError and warmUp does nothing', async () => {
    const client = createFakeAiClient({ meter: recordingMeter(), sessionClock: () => 0 });
    const drain = async (): Promise<void> => { for await (const _ of client.speakStream('Hi.')) { /* nothing */ } };
    await expect(drain()).rejects.toBeInstanceOf(AiUnavailableError);
    await expect(client.warmUp()).resolves.toBeUndefined();
  });

  it('still answers when the meter throws', async () => {
    const meter = recordingMeter();
    meter.record = () => { throw new Error('meter broke'); };
    const client = createFakeAiClient({ meter, sessionClock: () => 0 });
    await expect(client.run('polishEnglish', PRIVATE_INPUTS.polishEnglish)).resolves.toMatchObject({ source: 'rule' });
  });
});
