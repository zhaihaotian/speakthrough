import { describe, expect, it } from 'vitest';
import { UTTERANCE_CATEGORIES } from '@/contracts';
import type { AiClient } from '@/contracts';
import { APPROACH_CASES, CLARIFY_CASES, HOW_TO_SAY_CASES, POLISH_CASES, UTTERANCE_CASES } from './evalCases';
import { BRAIN_MOMENTS } from './evidence/brainMoments';
import { COACH_CASES, HOW_TO_SAY_ZH_CASES } from './evalCases12';
import { brainFewShot } from './tasks/brainFewShot';
import { interviewerTurn } from './tasks/interviewerTurn';
import { HELD_OUT_CLARIFY_CASES, HELD_OUT_POLISH_CASES, HELD_OUT_UTTERANCE_CASES } from './evalCasesHeldOut';
import { evalOptionsFromUrl, runEvals } from './evals';
import { createFakeAiClient } from './fake';
import { TASKS, TEXT_TASK_NAMES } from './tasks';
import { squash } from './text';
import { recordingMeter } from './testing';

const ruleClient = (): AiClient => createFakeAiClient({ meter: recordingMeter(), sessionClock: () => 0 });

const BRAIN_TUNING = BRAIN_MOMENTS.filter((m) => !m.heldOut).length;
const BRAIN_HELD_OUT = BRAIN_MOMENTS.length - BRAIN_TUNING;
// The brain's moments run on both engines (two columns).
// Wave 12: the sound-alike Chinese cases run in the howToSay column; coachTurns has its own.
const TUNING_TOTAL = UTTERANCE_CASES.length + APPROACH_CASES.length + CLARIFY_CASES.length + POLISH_CASES.length + HOW_TO_SAY_CASES.length
  + HOW_TO_SAY_ZH_CASES.length + 2 * BRAIN_TUNING + COACH_CASES.length;
const HELD_OUT_TOTAL = HELD_OUT_UTTERANCE_CASES.length + HELD_OUT_CLARIFY_CASES.length + HELD_OUT_POLISH_CASES.length + 2 * BRAIN_HELD_OUT;

describe('labelled sets', () => {
  it('are as large as the briefs ask, and the tuning set covers every utterance category', () => {
    expect(UTTERANCE_CASES.length).toBeGreaterThanOrEqual(40);
    expect(APPROACH_CASES).toHaveLength(12);
    expect(CLARIFY_CASES.length).toBeGreaterThanOrEqual(8);
    expect(POLISH_CASES.length).toBeGreaterThanOrEqual(8);
    expect(HOW_TO_SAY_CASES).toHaveLength(4);
    expect(HOW_TO_SAY_ZH_CASES.length).toBeGreaterThanOrEqual(5);
    expect(COACH_CASES.length).toBeGreaterThanOrEqual(3);
    // Both the "enumerate" and the "traverse" sound-alikes are in the set.
    expect(HOW_TO_SAY_ZH_CASES.map((c) => c.meant)).toEqual(expect.arrayContaining(['枚举', '遍历']));
    expect(HELD_OUT_UTTERANCE_CASES.length).toBeGreaterThanOrEqual(40);
    const intended = new Set(UTTERANCE_CASES.map((c) => c.expect[0]));
    for (const category of UTTERANCE_CATEGORIES) expect(intended.has(category), category).toBe(true);
    // The brain's moments: one per acceptance moment, half held out.
    expect(BRAIN_MOMENTS.length).toBeGreaterThanOrEqual(10);
    expect(Math.abs(BRAIN_TUNING - BRAIN_HELD_OUT)).toBeLessThanOrEqual(1);
  });

  it('have no duplicates, and the held-out set shares nothing with the tuning set', () => {
    const key = (text: string): string => squash(text);
    const all = [
      ...UTTERANCE_CASES.map((c) => `${key(c.utterance)}|${c.pending ?? ''}|${String(c.coding)}`), ...APPROACH_CASES.map((c) => key(c.utterance)),
      ...CLARIFY_CASES.map((c) => `q|${key(c.question)}`),
    ];
    expect(new Set(all).size).toBe(all.length);
    const tuned = new Set([...UTTERANCE_CASES.map((c) => key(c.utterance)), ...CLARIFY_CASES.map((c) => key(c.question)), ...POLISH_CASES.map((c) => key(c.utterance))]);
    const heldOut = [...HELD_OUT_UTTERANCE_CASES.map((c) => key(c.utterance)), ...HELD_OUT_CLARIFY_CASES.map((c) => key(c.question)), ...HELD_OUT_POLISH_CASES.map((c) => key(c.utterance))];
    expect(new Set(heldOut).size).toBe(heldOut.length);
    for (const sentence of heldOut) expect(tuned.has(sentence), sentence).toBe(false);
  });

  it('are not leaked into any prompt as a few-shot example', () => {
    const prompts = squash([...TEXT_TASK_NAMES.map((name) => TASKS[name].system), interviewerTurn.system, JSON.stringify(brainFewShot())].join(' '));
    const sentences = [
      ...UTTERANCE_CASES.map((c) => c.utterance), ...APPROACH_CASES.map((c) => c.utterance), ...CLARIFY_CASES.map((c) => c.question),
      ...POLISH_CASES.map((c) => c.utterance), ...HOW_TO_SAY_CASES.map((c) => c.english),
      ...HOW_TO_SAY_ZH_CASES.map((c) => c.english), ...COACH_CASES.flatMap((c) => c.input.turns.map((t) => t.text)),
      ...HELD_OUT_UTTERANCE_CASES.map((c) => c.utterance), ...HELD_OUT_CLARIFY_CASES.map((c) => c.question), ...HELD_OUT_POLISH_CASES.map((c) => c.utterance),
    ].filter((s) => squash(s).length >= 12);
    for (const sentence of sentences) expect(prompts.includes(squash(sentence)), sentence).toBe(false);
  });
});

describe('runEvals', () => {
  it('reports accuracy, latency, sources and every miss per task, with the held-out set apart', async () => {
    const progress: string[] = [];
    const report = await runEvals(ruleClient(), (message) => progress.push(message));
    expect(report.tasks.map((t) => t.task)).toEqual(['classifyUtterance', 'classifyApproach', 'answerClarification', 'polishEnglish', 'howToSay', 'interviewerTurn', 'interviewerTurn', 'coachTurns']);
    expect(report.tasks.filter((t) => t.task === 'interviewerTurn').map((t) => t.engine)).toEqual(['device', 'cloud']);
    expect(report.total).toBe(TUNING_TOTAL);
    expect(report.correct).toBe(report.tasks.reduce((sum, t) => sum + t.correct, 0));
    expect(report.accuracy).toBeCloseTo(report.correct / report.total);
    expect(report.heldOut.tasks.map((t) => t.task)).toEqual(['classifyUtterance', 'answerClarification', 'polishEnglish', 'interviewerTurn', 'interviewerTurn']);
    expect(report.heldOut.total).toBe(HELD_OUT_TOTAL);
    expect(report.heldOut.correct).toBe(report.heldOut.tasks.reduce((sum, t) => sum + t.correct, 0));
    for (const task of [...report.tasks, ...report.heldOut.tasks]) {
      expect(task.misses).toHaveLength(task.total - task.correct);
      if (task.task === 'interviewerTurn') {
        // The rule-only client has no brain: every case is a miss, reported, not thrown.
        expect(task.correct).toBe(0);
        expect(task.misses.every((m) => m.source === 'error' && /interviewerTurn has no rule/.test(m.got))).toBe(true);
        continue;
      }
      expect(task.sources).toEqual({ on_device: 0, cloud: 0, rule: task.total });
      expect(task.accuracy).toBeCloseTo(task.correct / task.total);
      for (const miss of task.misses) expect(miss).toMatchObject({ input: expect.any(String) as unknown, expected: expect.any(String) as unknown, got: expect.any(String) as unknown, source: 'rule' });
    }
    expect(report.tasks.every((t) => t.set === 'tuning')).toBe(true);
    expect(report.heldOut.tasks.every((t) => t.set === 'heldOut')).toBe(true);
    expect(progress[0]).toBe('classifyUtterance 1/' + UTTERANCE_CASES.length);
    expect(progress).toContain('held-out classifyUtterance 1/' + HELD_OUT_UTTERANCE_CASES.length);
    expect(progress.at(-1)).toBe(`done: ${report.correct}/${report.total} · held-out: ${report.heldOut.correct}/${report.heldOut.total}`);
  });

  it('runs only the sets and tasks that were asked for', async () => {
    const tuningOnly = await runEvals(ruleClient(), undefined, { sets: ['tuning'], tasks: ['answerClarification'] });
    expect(tuningOnly.tasks.map((t) => t.task)).toEqual(['answerClarification']);
    expect(tuningOnly.heldOut).toEqual({ total: 0, correct: 0, accuracy: 0, tasks: [] });
    const progress: string[] = [];
    const heldOutOnly = await runEvals(ruleClient(), (message) => progress.push(message), { sets: ['heldOut'] });
    expect(heldOutOnly.total).toBe(0);
    expect(heldOutOnly.heldOut.total).toBe(HELD_OUT_TOTAL);
    expect(progress.at(-1)).toMatch(/^done: 0\/0 · held-out: \d+\/\d+$/);
  });

  it('reads the switches from the page URL', () => {
    expect(evalOptionsFromUrl('?evals')).toEqual({});
    expect(evalOptionsFromUrl('?evals&set=tuning')).toEqual({ sets: ['tuning'] });
    expect(evalOptionsFromUrl('?evals&set=heldout&task=classifyUtterance,answerClarification,nonsense')).toEqual({ sets: ['heldOut'], tasks: ['classifyUtterance', 'answerClarification'] });
    expect(evalOptionsFromUrl('?evals&task=interviewerTurn')).toEqual({ tasks: ['interviewerTurn'] });
    expect(evalOptionsFromUrl('?evals&set=everything&task=speak')).toEqual({});
    expect(evalOptionsFromUrl('?evals&task=interviewerTurn&engine=device')).toEqual({ tasks: ['interviewerTurn'], engines: ['device'] });
    expect(evalOptionsFromUrl('?evals&engine=cloud')).toEqual({ engines: ['cloud'] });
    expect(evalOptionsFromUrl('?evals&engine=both')).toEqual({});
    expect(evalOptionsFromUrl('?evals&task=coachTurns,howToSay')).toEqual({ tasks: ['coachTurns', 'howToSay'] });
  });

  it('the engine filter runs the brain on that engine only and leaves the other tasks alone', async () => {
    const device = await runEvals(ruleClient(), undefined, { engines: ['device'] });
    expect(device.tasks.filter((t) => t.task === 'interviewerTurn').map((t) => t.engine)).toEqual(['device']);
    expect(device.heldOut.tasks.filter((t) => t.task === 'interviewerTurn').map((t) => t.engine)).toEqual(['device']);
    expect(device.tasks.map((t) => t.task)).toContain('classifyUtterance');
    const cloud = await runEvals(ruleClient(), undefined, { sets: ['tuning'], tasks: ['interviewerTurn'], engines: ['cloud'] });
    expect(cloud.tasks.map((t) => [t.task, t.engine])).toEqual([['interviewerTurn', 'cloud']]);
  });

  it('the deterministic rules alone hold a floor (what the app does with no model at all)', async () => {
    const report = await runEvals(ruleClient());
    const accuracy = Object.fromEntries(report.tasks.map((t) => [t.task, t.accuracy]));
    expect(accuracy.classifyUtterance).toBeGreaterThanOrEqual(0.9);
    expect(accuracy.classifyApproach).toBeGreaterThanOrEqual(0.7);
    expect(accuracy.answerClarification).toBeGreaterThanOrEqual(0.85);
    expect(accuracy.polishEnglish).toBeGreaterThanOrEqual(0.75);
    // The rule cannot write alternatives, so howToSay only passes with a model; nor can it coach.
    expect(accuracy.howToSay).toBe(0);
    expect(accuracy.coachTurns).toBe(0);
  });

  it('no clarification leaks the approach, in either set, with no model at all', async () => {
    const report = await runEvals(ruleClient(), undefined, { tasks: ['answerClarification'] });
    for (const task of [...report.tasks, ...report.heldOut.tasks]) {
      for (const miss of task.misses) expect(miss.got, miss.input).not.toMatch(/sliding window|two pointers|hash ?map|hash ?set|dictionary|last index|\byes\b|would work|good idea/i);
    }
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
    expect(report.heldOut.tasks.find((t) => t.task === 'answerClarification')?.correct).toBe(0);
    expect(byTask.answerClarification?.correct).toBe(0);
    expect(byTask.polishEnglish?.correct).toBe(0);
    expect(byTask.classifyUtterance).toMatchObject({ avgLatencyMs: 800, maxLatencyMs: 800, sources: { on_device: UTTERANCE_CASES.length, cloud: 0, rule: 0 } });
  });
});
