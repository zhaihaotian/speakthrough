import { describe, expect, it } from 'vitest';
import { CHECK_ITEMS } from '@/contracts';
import type { Decision, Policy } from '@/contracts';
import { SCENARIO_A, SCENARIO_B, SCENARIO_INIT } from '../fixtures/scenarios';
import type { ScenarioStep } from '../fixtures/scenarios';
import { createPolicy } from '../policy';
import { strictPolicy } from './testkit';

interface Replayed {
  step: ScenarioStep;
  decision: Decision;
}

/** Replays a scenario event by event, asserting every decision against the fixture as it goes. */
function replay(steps: ScenarioStep[], policy: Policy = strictPolicy()): Replayed[] {
  const out: Replayed[] = [];
  for (const step of steps) {
    const decision = policy.dispatch(step.event);
    const { expect: want } = step;
    const at = `${step.label} (t=${step.event.at})`;
    expect({ move: decision.move, say: decision.say }, at).toEqual({ move: want.move, say: want.say });
    expect(decision.effects, at).toEqual(want.effects);
    // Which items an event covers matters; the order they are listed in does not.
    expect(decision.checks.map((c) => c.item).sort(), at).toEqual([...want.checks].sort());
    expect(decision.tag, at).toBe(want.tag);
    expect(decision.note, at).toBe(want.note ?? null);
    expect(decision.askChip, at).toBe(want.askChip ?? false);
    expect(decision.hintLevel, at).toBe(want.hintLevel ?? null);
    expect(decision.replayRate, at).toBe(want.replayRate ?? null);
    expect(decision.followUp, at).toEqual(want.followUp ?? null);
    for (const [item, detail] of Object.entries(want.details ?? {})) {
      expect(decision.checks.find((c) => c.item === item)?.state.detail, `${at}: ${item}`).toBe(detail);
    }
    const view = policy.view();
    if (want.pending !== undefined) expect(view.pending, at).toBe(want.pending);
    if (want.phase !== undefined) expect(view.phase, at).toBe(want.phase);
    out.push({ step, decision });
  }
  return out;
}

function saidAfter(replayed: Replayed[], label: string): string[] {
  const from = replayed.findIndex((r) => r.step.label.includes(label));
  expect(from, label).toBeGreaterThanOrEqual(0);
  return replayed.slice(from).flatMap((r) => (r.decision.move === 'silent' ? [] : [r.decision.move]));
}

describe('scenario A: straight to the optimal approach', () => {
  it('replays the walkthrough move for move', () => {
    replay(SCENARIO_A);
  });

  it('gives the go-ahead at once and never asks for a brute force', () => {
    const replayed = replay(SCENARIO_A);
    const approach = replayed.find((r) => r.step.label.startsWith('⑤'));
    expect(approach?.decision.move).toBe('goAhead');
    expect(approach?.decision.say).toBe('Sounds good. Go ahead and code it.');
    expect(replayed.some((r) => r.decision.move === 'pushOptimize')).toBe(false);
  });

  it('re-asks nothing after "I\'m done": the first line after the tests pass is the follow-up', () => {
    const replayed = replay(SCENARIO_A);
    const afterDone = saidAfter(replayed, "\"I think I'm done\"");
    expect(afterDone[0]).toBe('followUp');
    const asks = ['askComplexity', 'askWalkthrough', 'askFailingInput', 'pointAtBug', 'askApproachFirst', 'pushOptimize'];
    expect(afterDone.filter((m) => asks.includes(m))).toEqual([]);
  });

  it('ends with every checklist item covered by the candidate, no hints, and the session finished', () => {
    const policy = strictPolicy();
    replay(SCENARIO_A, policy);
    const view = policy.view();
    for (const item of CHECK_ITEMS) expect(view.checklist[item], item).toBeDefined();
    for (const item of ['clarify', 'approach', 'complexity', 'edgeCases', 'verify', 'hiddenTests'] as const) {
      expect(view.checklist[item]?.by, item).toBe('candidate');
    }
    expect(view.checklist.hintsUsed).toBe(0);
    expect(view.hintLevel).toBe(0);
    expect(view.approach).toEqual({ id: 'window-last-seen', quality: 'optimal' });
    expect(view.complexity).toEqual({ time: 'O(n)', space: 'O(k)' });
    expect(view.edgeIdsCovered).toEqual(['empty', 'all-same', 'left-backwards']);
    expect(view.followUpsAsked).toEqual([0, 2]);
    expect(view.ended).toBe(true);
    expect(view.phase).toBe('ended');
  });
});

describe('scenario B: brute force first', () => {
  it('replays the walkthrough move for move', () => {
    replay(SCENARIO_B);
  });

  it('pushes once, then lets them code it when they ask, without ever asking them to', () => {
    const replayed = replay(SCENARIO_B);
    const said = replayed.flatMap((r) => (r.decision.say === null ? [] : [r.decision.say]));
    expect(said.slice(1, 3)).toEqual(['That works. Can you do better?', 'Sure, go ahead.']);
    for (const line of said) expect(line).not.toMatch(/brute/i);
  });

  it('does not ask for a walkthrough after v1: they had run the examples', () => {
    const replayed = replay(SCENARIO_B);
    expect(replayed.some((r) => r.decision.move === 'askWalkthrough')).toBe(false);
    const v1 = replayed.find((r) => r.step.label.startsWith('⑨ 08:11'));
    expect(v1?.decision.move).toBe('pushOptimize');
  });

  it('checks in after 90 quiet seconds and only then gives the leading hint', () => {
    const replayed = replay(SCENARIO_B);
    const stuck = replayed.filter((r) => r.step.label.startsWith('⑩ 11:'));
    expect(stuck.map((r) => r.decision.move)).toEqual(['checkIn', 'hint']);
    expect(stuck[0]?.decision.hintLevel).toBeNull();
    expect(stuck[1]?.decision.say).toBe(SCENARIO_INIT.problem.hidden.hints.leading);
    expect(stuck[1]?.decision.rephrase).toBe('hint');
  });

  it('asks about "abba" instead of saying the code is incorrect, and afterwards asks only for the space complexity', () => {
    const replayed = replay(SCENARIO_B);
    const abba = replayed.find((r) => r.decision.move === 'askFailingInput');
    expect(abba?.decision.say).toContain('"abba"');
    expect(abba?.decision.rephrase).toBe('none');
    const complexityAsks = replayed.filter((r) => r.decision.move === 'askComplexity');
    expect(complexityAsks.map((r) => r.decision.say)).toEqual(['Good. And the space complexity?']);
  });

  it('ends with the follow-up, the self-assessment and the wrap-up, in that order', () => {
    const replayed = replay(SCENARIO_B);
    const tail = saidAfter(replayed, '⑬ 17:40');
    expect(tail).toEqual(['followUp', 'answer', 'ackFollowUp', 'followUp', 'ackFollowUp', 'selfAssess', 'wrapUp', 'ack']);
  });

  it('records who covered what: the hint, the bug the test caught, the space complexity that was asked for', () => {
    const policy = strictPolicy();
    replay(SCENARIO_B, policy);
    const { checklist, hintLevel, approach, complexity, ended } = policy.view();
    expect(checklist.hintsUsed).toBe(1);
    expect(hintLevel).toBe(2);
    expect(checklist.stuckSec).toBeGreaterThanOrEqual(90);
    expect(checklist.complexity?.by).toBe('interviewer');
    expect(checklist.hiddenTests).toMatchObject({ by: 'interviewer', detail: 'v3: 13 / 13' });
    expect(checklist.verify?.by).toBe('candidate');
    expect(checklist.edgeCases?.detail).toContain('"abba" · caught by a hidden test');
    expect(approach).toEqual({ id: 'window-last-seen', quality: 'optimal' });
    expect(complexity).toEqual({ time: 'O(n)', space: 'O(k)' });
    expect(ended).toBe(true);
  });
});

describe('the exported factory', () => {
  it('createPolicy replays both scenarios exactly like the engine under test', () => {
    replay(SCENARIO_A, createPolicy(SCENARIO_INIT));
    replay(SCENARIO_B, createPolicy(SCENARIO_INIT));
  });

  it('is silent before start and after finish', () => {
    const policy = createPolicy(SCENARIO_INIT);
    expect(policy.dispatch({ kind: 'tick', at: 1 }).move).toBe('silent');
    expect(policy.view().phase).toBe('opening');
    replay(SCENARIO_A, policy);
    for (const event of SCENARIO_A.map((s) => s.event)) {
      const later = policy.dispatch({ ...event, at: event.at + 2000 });
      expect(later).toMatchObject({ move: 'silent', say: null, effects: [], checks: [], note: null });
    }
  });
});
