// The fixed task table (wave 13): every task has exactly one place to run, and no routing value can
// move it or give it a second model.

import { describe, expect, it } from 'vitest';
import { CLOUD_TASKS, DEFAULT_ROUTING, DEVICE_TASKS } from '@/contracts';
import type { TaskName } from '@/contracts';
import { resolveRoute } from './router';
import { routingWith } from './testing';

const ALL_TASKS: readonly TaskName[] = [
  'interviewerAct', 'howToSay', 'coachTurns', 'reviewCode', 'finalReport', 'generateProblem', 'speak', 'refineTurn', 'polishEnglish', 'hearTurn',
];

describe('resolveRoute', () => {
  it('the owner\'s table: one engine and one model per task', () => {
    const table = Object.fromEntries(ALL_TASKS.map((task) => {
      const route = resolveRoute(task, DEFAULT_ROUTING);
      return [task, route.where === 'cloud' ? `${route.model} ${route.patience}` : route.where];
    }));
    expect(table).toEqual({
      interviewerAct: 'gemini-3.8-flash interactive',
      howToSay: 'gemini-3.8-flash interactive',
      coachTurns: 'gemini-3.8-flash interactive',
      reviewCode: 'gemini-3.8-flash interactive',
      finalReport: 'gemini-3.8-flash patient',
      generateProblem: 'gemini-3.8-flash patient',
      speak: 'gemini-3.8-flash-tts interactive',
      refineTurn: 'device',
      polishEnglish: 'device',
      hearTurn: 'speech',
    });
    // Every task is in exactly one place.
    for (const task of ALL_TASKS) {
      const places = [CLOUD_TASKS.includes(task as never), DEVICE_TASKS.includes(task as never), task === 'hearTurn'].filter(Boolean);
      expect(places, task).toHaveLength(1);
    }
  });

  it('timeouts by task: interactive cloud, long answers, Gemini Nano', () => {
    const policy = routingWith({ cloudTimeoutMs: 9000, strongTimeoutMs: 40_000, onDeviceTimeoutMs: 5000 });
    expect(resolveRoute('interviewerAct', policy)).toMatchObject({ timeoutMs: 9000 });
    expect(resolveRoute('coachTurns', policy)).toMatchObject({ timeoutMs: 40_000 });
    expect(resolveRoute('finalReport', policy)).toMatchObject({ timeoutMs: 40_000 });
    expect(resolveRoute('refineTurn', policy)).toEqual({ where: 'device', timeoutMs: 5000 });
  });

  it('a model name from the routing replaces the default; a device task stays on the device whatever is set', () => {
    const policy = routingWith({}, { interviewerAct: 'gemini-3.5-flash-lite' });
    expect(resolveRoute('interviewerAct', policy)).toMatchObject({ where: 'cloud', model: 'gemini-3.5-flash-lite' });
    const odd = { ...policy, models: { ...policy.models, polishEnglish: 'gemini-3.8-flash' } } as typeof policy;
    expect(resolveRoute('polishEnglish', odd)).toMatchObject({ where: 'device' });
  });

  it('a bad timeout from the routing keeps the bundled one', () => {
    const policy = routingWith({ cloudTimeoutMs: Number.NaN, onDeviceTimeoutMs: -1 });
    expect(resolveRoute('reviewCode', policy)).toMatchObject({ timeoutMs: DEFAULT_ROUTING.cloudTimeoutMs });
    expect(resolveRoute('refineTurn', policy)).toMatchObject({ timeoutMs: DEFAULT_ROUTING.onDeviceTimeoutMs });
  });
});
