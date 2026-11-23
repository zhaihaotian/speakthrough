import { describe, expect, it } from 'vitest';
import { UTTERANCE_CATEGORIES } from '@/contracts';
import type { AiClient } from '@/contracts';
import { APPROACH_CASES, CLARIFY_CASES, HOW_TO_SAY_CASES, POLISH_CASES, UTTERANCE_CASES } from './evalCases';
import { runEvals } from './evals';
import { createFakeAiClient } from './fake';
import { TASKS, TEXT_TASK_NAMES } from './tasks';
import { squash } from './text';
import { recordingMeter } from './testing';

const ruleClient = (): AiClient => createFakeAiClient({ meter: recordingMeter(), sessionClock: () => 0 });

describe('labelled set', () => {
  it('is as large as the brief asks, and covers every utterance category', () => {
    expect(UTTERANCE_CASES.length).toBeGreaterThanOrEqual(40);
    expect(APPROACH_CASES).toHaveLength(12);
    expect(CLARIFY_CASES).toHaveLength(8);
    expect(POLISH_CASES).toHaveLength(8);
    expect(HOW_TO_SAY_CASES).toHaveLength(4);
    const intended = new Set(UTTERANCE_CASES.map((c) => c.expect[0]));
    for (const category of UTTERANCE_CATEGORIES) expect(intended.has(category), category).toBe(true);
  });

  it('has no duplicates', () => {
    const all = [...UTTERANCE_CASES.map((c) => `${c.utterance}|${c.pending ?? ''}|${String(c.coding)}`), ...APPROACH_CASES.map((c) => c.utterance), ...CLARIFY_CASES.map((c) => c.question)];
    expect(new Set(all).size).toBe(all.length);
  });

  it('is not leaked into any prompt as a few-shot example', () => {
    const prompts = squash(TEXT_TASK_NAMES.map((name) => TASKS[name].system).join(' '));
    const sentences = [
      ...UTTERANCE_CASES.map((c) => c.utterance), ...APPROACH_CASES.map((c) => c.utterance), ...CLARIFY_CASES.map((c) => c.question),
      ...POLISH_CASES.map((c) => c.utterance), ...HOW_TO_SAY_CASES.map((c) => c.english),
    ].filter((s) => squash(s).length >= 12);
    for (const sentence of sentences) expect(prompts.includes(squash(sentence)), sentence).toBe(false);
  });
});

describe('runEvals', () => {
  it('reports accuracy, latency, sources and every miss per task', async () => {
    const progress: string[] = [];
    const report = await runEvals(ruleClient(), (message) => progress.push(message));
    expect(report.tasks.map((t) => t.task)).toEqual(['classifyUtterance', 'classifyApproach', 'answerClarification', 'polishEnglish', 'howToSay']);
    expect(report.total).toBe(UTTERANCE_CASES.length + 12 + 8 + 8 + 4);
    expect(report.correct).toBe(report.tasks.reduce((sum, t) => sum + t.correct, 0));
    expect(report.accuracy).toBeCloseTo(report.correct / report.total);
    for (const task of report.tasks) {
      expect(task.misses).toHaveLength(task.total - task.correct);
      expect(task.sources).toEqual({ on_device: 0, cloud: 0, rule: task.total });
      expect(task.accuracy).toBeCloseTo(task.correct / task.total);
      for (const miss of task.misses) expect(miss).toMatchObject({ input: expect.any(String) as unknown, expected: expect.any(String) as unknown, got: expect.any(String) as unknown, source: 'rule' });
    }
    expect(progress[0]).toBe('classifyUtterance 1/' + UTTERANCE_CASES.length);
    expect(progress.at(-1)).toBe(`done: ${report.correct}/${report.total}`);
  });

  it('the deterministic rules alone hold a floor (what the app does with no model at all)', async () => {
    const report = await runEvals(ruleClient());
    const accuracy = Object.fromEntries(report.tasks.map((t) => [t.task, t.accuracy]));
    expect(accuracy.classifyUtterance).toBeGreaterThanOrEqual(0.9);
    expect(accuracy.classifyApproach).toBeGreaterThanOrEqual(0.7);
    expect(accuracy.answerClarification).toBeGreaterThanOrEqual(0.75);
    expect(accuracy.polishEnglish).toBeGreaterThanOrEqual(0.75);
    // The rule cannot write alternatives, so howToSay only passes with a model.
    expect(accuracy.howToSay).toBe(0);
  });

  it('counts a call that throws as a miss instead of failing the run', async () => {
    const broken: AiClient = {
      run: () => Promise.reject(new Error('model exploded')),
      speakStream: () => { throw new Error('unused'); },
      warmUp: () => Promise.resolve(),
    };
    const report = await runEvals(broken);
    expect(report.correct).toBe(0);
    expect(report.tasks[0]?.misses[0]).toMatchObject({ got: 'error: model exploded', source: 'error' });
    expect(report.tasks[0]?.avgLatencyMs).toBe(0);
  });

  it('judges a model-style client by what it returns', async () => {
    // A "model" that calls everything a question: only the real questions may count as right.
    const always: AiClient = {
      run: ((task: string) => Promise.resolve({
        task, source: 'on_device', latencyMs: 800,
        value: task === 'classifyUtterance' ? { category: 'question', also: [], time: null, space: null, edgeIds: [] }
          : task === 'classifyApproach' ? { id: 'brute', quality: 'brute' }
          : task === 'answerClarification' ? { answer: 'Use a sliding window with a hash map.' }
          : task === 'polishEnglish' ? { said: 'not in the utterance', better: 'x', why: null }
          : { say: 'ok', alts: [] },
      })) as unknown as AiClient['run'],
      speakStream: () => { throw new Error('unused'); },
      warmUp: () => Promise.resolve(),
    };
    const report = await runEvals(always);
    const byTask = Object.fromEntries(report.tasks.map((t) => [t.task, t]));
    // Cases that also expect an edge id or a complexity are not satisfied by the category alone.
    const plainQuestions = UTTERANCE_CASES.filter((c) => c.expect.includes('question') && !c.edgeIds && c.time === undefined && c.space === undefined);
    expect(plainQuestions.length).toBeGreaterThan(0);
    expect(byTask.classifyUtterance?.correct).toBe(plainQuestions.length);
    expect(byTask.classifyApproach?.correct).toBe(3);
    expect(byTask.answerClarification?.correct).toBe(0);
    expect(byTask.polishEnglish?.correct).toBe(0);
    expect(byTask.classifyUtterance).toMatchObject({ avgLatencyMs: 800, maxLatencyMs: 800, sources: { on_device: UTTERANCE_CASES.length, cloud: 0, rule: 0 } });
  });
});
