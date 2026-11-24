// End-to-end replays: the two walkthrough sessions driven through the real controller and the
// real interviewer policy, with fakes only at the edges (AI, speech, voice, runner).

import { describe, expect, it } from 'vitest';
import type { CodeReview, CreatePolicy, Decision, JudgeSummary, PolicyEvent, Problem, UtteranceInfo } from '@/contracts';
import { setup } from './testkit/harness';
import { judgeResult, runResult } from './testkit/problem';

interface Step {
  label: string;
  event: PolicyEvent;
  expect: {
    move: Decision['move'];
    say: string | null;
    effects: Decision['effects'];
    tag: string | null;
    note?: string;
    askChip?: boolean;
    hintLevel?: number;
    replayRate?: number;
    followUp?: Decision['followUp'];
  };
}

interface Real {
  createPolicy: CreatePolicy;
  SCENARIO_A: Step[];
  SCENARIO_B: Step[];
  SCENARIO_PROBLEM: Problem;
}

// The policy is another workstream's module. A path held in a variable is resolved when the test
// runs, so this file still loads (and the replays are skipped) if that module is missing.
async function loadReal(): Promise<Real | null> {
  try {
    const policyPath = './policy';
    const fixturesPath = './fixtures/scenarios';
    const policy = await import(/* @vite-ignore */ policyPath) as Pick<Real, 'createPolicy'>;
    const fixtures = await import(/* @vite-ignore */ fixturesPath) as Omit<Real, 'createPolicy'>;
    if (typeof policy.createPolicy !== 'function' || !Array.isArray(fixtures.SCENARIO_A)) return null;
    return { createPolicy: policy.createPolicy, ...fixtures };
  } catch {
    return null;
  }
}

const real = await loadReal();

const ANSWER = 'Yes. That is fine to assume.';
/** While the candidate is typing towards the next version, an edit at least this often. */
const TYPING_EVERY_SEC = 30;

function codeOf(lines: number, chars: number): string {
  const body = Array.from({ length: lines }, (_, i) => `x${i} = 0`).join('\n');
  return body + '#'.repeat(Math.max(0, chars - body.length));
}

function toJudgeResult(summary: JudgeSummary) {
  const fail = summary.shortestFail;
  return judgeResult({
    total: summary.total,
    passed: summary.passed,
    tooSlow: summary.tooSlow,
    ...(summary.error !== null ? { fatal: summary.error } : {}),
    ...(fail ? { fail: { label: fail.input, expected: fail.expected, got: fail.got, edgeId: fail.edgeId } } : {}),
  });
}

async function replay(steps: Step[], problem: Problem, createPolicy: CreatePolicy) {
  const log: { event: PolicyEvent; decision: Decision }[] = [];
  const h = setup({
    problem,
    createPolicy: (init) => {
      const policy = createPolicy(init);
      return {
        view: () => policy.view(),
        brief: (request) => policy.brief(request),
        dispatch(event) {
          const decision = policy.dispatch(event);
          log.push({ event, decision });
          return decision;
        },
      };
    },
  });

  // What the edges answer, taken from the scenario itself.
  const said = new Map<string, UtteranceInfo>();
  const reviews: (CodeReview | null)[] = [];
  const picks: number[] = [];
  h.runner.judgeOutcomes = [];
  for (const { event } of steps) {
    if (event.kind === 'utterance') said.set(event.info.text, event.info);
    else if (event.kind === 'judged') {
      // A null result in a scenario means the runner itself failed.
      h.runner.judgeOutcomes.push(event.result ? toJudgeResult(event.result) : new Error('the runner failed'));
    }
    else if (event.kind === 'reviewed') reviews.push(event.review);
    else if (event.kind === 'followUpAsked') picks.push(event.index);
  }
  h.ai.on('classifyUtterance', (input) => {
    const info = said.get(input.utterance);
    if (!info) throw new Error(`not in the scenario: ${input.utterance}`);
    return { category: info.category, also: info.also, time: info.time, space: info.space, edgeIds: info.edgeIds };
  });
  h.ai.on('classifyApproach', (input) => said.get(input.utterance)?.approach ?? { id: null, quality: 'unclear' });
  h.ai.on('answerClarification', () => ({ answer: ANSWER }));
  h.ai.on('reviewCode', () => {
    const review = reviews.shift();
    if (!review) throw new Error('no review in the scenario');
    return review;
  });
  h.ai.on('pickFollowUp', (input) => ({ index: picks.shift() ?? input.followUps[0]?.index ?? 0 }));

  const goTo = async (sec: number) => {
    const ms = sec * 1000 - h.clock.now();
    if (ms > 0) await h.clock.advance(ms);
  };

  let lastAt = 0;
  for (const { event } of steps) {
    if (event.kind === 'start') {
      await h.start();
      continue;
    }
    // These are produced by the controller itself, not fed in.
    if (event.kind === 'judged' || event.kind === 'reviewed' || event.kind === 'followUpAsked') continue;

    if (event.kind === 'codeChanged') {
      // A real candidate types all the way to this state; without that the policy would (rightly)
      // see a long silence and check in.
      for (let t = lastAt + TYPING_EVERY_SEC; t < event.at; t += TYPING_EVERY_SEC) {
        await goTo(t);
        h.actions.setCode(`${h.view().code}\n# typing ${t}`);
        await h.settle();
      }
    }
    await goTo(event.at);
    if (event.kind === 'utterance') h.speech.final(event.info.text);
    else if (event.kind === 'codeChanged') h.actions.setCode(codeOf(event.lines, event.chars));
    else if (event.kind === 'run') {
      h.runner.runOutcome = runResult(event.ok);
      await h.actions.run();
    } else if (event.kind === 'doneButton') h.actions.done();
    else if (event.kind === 'ask') h.actions.ask();
    else if (event.kind === 'endPressed') h.actions.end();
    await h.settle();
    lastAt = event.at;
  }
  return { h, log };
}

function withoutCrashFacts(result: JudgeSummary | null): JudgeSummary | null {
  if (!result) return null;
  const { crashed: _crashed, ...rest } = result;
  void _crashed;
  if (!rest.shortestFail) return rest;
  const { crash: _crash, ...fail } = rest.shortestFail;
  void _crash;
  return { ...rest, shortestFail: fail };
}

/** Finds, in order, the decision each scenario step led to. */
function matchSteps(steps: Step[], log: { event: PolicyEvent; decision: Decision }[]) {
  let cursor = 0;
  return steps.map((step) => {
    const wanted = step.event;
    for (let i = cursor; i < log.length; i += 1) {
      const entry = log[i];
      if (!entry || entry.event.kind !== wanted.kind) continue;
      if (wanted.kind === 'utterance' && entry.event.kind === 'utterance' && entry.event.info.text !== wanted.info.text) continue;
      // The controller ticks every second; the scenario lists only the ticks that matter, and the
      // move must come on exactly that second (not earlier, not later).
      if (wanted.kind === 'tick') {
        if (entry.event.at < wanted.at) continue;
        if (entry.event.at > wanted.at) break;
      }
      if (wanted.kind === 'codeChanged' && entry.event.at !== wanted.at) continue;
      cursor = i + 1;
      return { step, entry };
    }
    return { step, entry: null };
  });
}

function expectedInterviewerLines(steps: Step[], problem: Problem): string[] {
  const picks = steps.flatMap((s) => (s.event.kind === 'followUpAsked' ? [s.event.index] : []));
  const lines: string[] = [];
  for (const { expect: want } of steps) {
    if (want.effects.includes('answerQuestion')) lines.push(ANSWER);
    else if (want.effects.includes('pickFollowUp')) {
      lines.push(`${want.say ?? ''} ${problem.hidden.followUps[picks.shift() ?? -1]?.ask ?? ''}`.trim());
    } else if (want.say !== null) lines.push(want.say);
  }
  return lines;
}

describe.skipIf(real === null)('end-to-end replay with the real policy', () => {
  const scenarios = real ? [['A', real.SCENARIO_A] as const, ['B', real.SCENARIO_B] as const] : [];

  it.each(scenarios)('scenario %s: every step leads to the decision the walkthrough shows', async (_name, steps) => {
    if (!real) return;
    const { log } = await replay(steps, real.SCENARIO_PROBLEM, real.createPolicy);

    for (const { step, entry } of matchSteps(steps, log)) {
      expect(entry, `no event for: ${step.label}`).not.toBeNull();
      if (!entry) continue;
      const { decision, event } = entry;
      const want = step.expect;
      expect({ move: decision.move, say: decision.say, effects: decision.effects }, step.label)
        .toEqual({ move: want.move, say: want.say, effects: want.effects });
      if (step.event.kind === 'utterance') expect(decision.tag, step.label).toBe(want.tag);
      if (want.note !== undefined) expect(decision.note, step.label).toBe(want.note);
      if (want.askChip !== undefined) expect(decision.askChip, step.label).toBe(want.askChip);
      if (want.hintLevel !== undefined) expect(decision.hintLevel, step.label).toBe(want.hintLevel);
      if (want.replayRate !== undefined) expect(decision.replayRate, step.label).toBe(want.replayRate);
      if (want.followUp !== undefined) expect(decision.followUp, step.label).toEqual(want.followUp);

      // What the controller built for the policy matches what the scenario feeds it directly.
      if (step.event.kind === 'utterance' && event.kind === 'utterance') {
        expect(event.info, step.label).toEqual(step.event.info);
        expect(event.at, step.label).toBe(step.event.at);
        // When it was said is the transcript line's time, never after the dispatch.
        expect(event.heardAt, step.label).toBe(step.event.heardAt);
        expect(event.heardAt, step.label).toBeLessThanOrEqual(event.at);
      }
      if (step.event.kind === 'judged' && event.kind === 'judged') {
        // The scenarios predate the v0.3 crash facts (crashed, shortestFail.crash): compare the rest.
        expect({ version: event.version, result: withoutCrashFacts(event.result) }, step.label)
          .toEqual({ version: step.event.version, result: step.event.result });
      }
      if (step.event.kind === 'reviewed' && event.kind === 'reviewed') {
        expect({ version: event.version, review: event.review }, step.label)
          .toEqual({ version: step.event.version, review: step.event.review });
      }
      if (step.event.kind === 'followUpAsked' && event.kind === 'followUpAsked') expect(event.index, step.label).toBe(step.event.index);
      if (step.event.kind === 'tick') expect(event.at, step.label).toBe(step.event.at);
    }
  });

  it.each(scenarios)('scenario %s: the transcript, the tags and the ending are the walkthrough\'s', async (name, steps) => {
    if (!real) return;
    const problem = real.SCENARIO_PROBLEM;
    const { h, log } = await replay(steps, problem, real.createPolicy);
    const view = h.view();

    expect(h.interviewerLines()).toEqual(expectedInterviewerLines(steps, problem));
    const tags = steps.flatMap((s) => (s.event.kind === 'utterance' ? [[s.event.info.text, s.expect.tag]] : []));
    expect(view.lines.filter((l) => l.who === 'you').map((l) => [l.text, l.tag])).toEqual(tags);
    expect(view.lines.filter((l) => l.askChip).map((l) => l.text)).toEqual(['Hmm… what if every character is the same?']);

    // House rules, on what was actually said.
    for (const line of h.interviewerLines()) {
      expect(line).not.toMatch(/\bwrong\b/i);
      expect(line).not.toMatch(/(write|code|implement) (the|a) brute force/i);
    }
    // Nothing is said by the interviewer that the policy did not decide.
    expect(log.filter((e) => e.decision.say !== null || e.decision.effects.some((x) => x === 'answerQuestion' || x === 'pickFollowUp')))
      .toHaveLength(h.interviewerLines().length);

    // The follow-up that opens with the cloud review's own praise is shown as coming from the cloud.
    const praised = view.lines.find((l) => l.who === 'interviewer' && l.text.startsWith("Nice, that's clean."));
    if (name === 'A') expect(praised).toMatchObject({ source: 'cloud' });

    // The interview ended by itself and waits for consent before any upload.
    expect(view.status).toBe('finishing');
    expect(view.report.state).toBe('confirm');
    expect(h.ai.tasks()).not.toContain('finalReport');
    const judged = steps.filter((s) => s.event.kind === 'judged').length;
    expect(view.version).toBe(judged);
    expect(view.report.payload?.solutions).toHaveLength(judged);
    expect(view.report.payload?.selfAssessment).toBe(name === 'A'
      ? 'I think it went well. I explained my idea before coding and checked the tricky case.'
      : 'I got there in the end, but I needed one hint, and I missed "abba" at first.');

    // Cloud: one complexity check per review the scenario shows, and nothing else left the device.
    const reviewed = steps.filter((s) => s.event.kind === 'reviewed').length;
    expect(h.ai.callsOf('reviewCode')).toHaveLength(reviewed);
    expect(view.privacyLog.filter((e) => e.where === 'cloud').map((e) => e.what)).toEqual(Array(reviewed).fill('Complexity check'));
  });

  it('scenario B: hint, replay, versions and the local report read like the walkthrough', async () => {
    if (!real) return;
    const { h } = await replay(real.SCENARIO_B, real.SCENARIO_PROBLEM, real.createPolicy);
    const view = h.view();
    const hints = real.SCENARIO_PROBLEM.hidden.hints;

    expect(view.hints).toEqual({ used: 1, max: 5, lastText: hints.leading });
    expect(view.lines.find((l) => l.hintLevel !== null)).toMatchObject({ text: hints.leading, hintLevel: 2 });
    expect(h.systemLines()).toContain('No talking or typing for 90 seconds');
    expect(h.systemLines()).toContain('Replaying at 0.8× speed');
    expect(h.speaker.spoken.find((s) => s.opts?.rate === 0.8)?.text).toBe(hints.leading);

    h.actions.declineReport();
    await h.settle();
    const report = h.view().report.report;
    // One saved version per hidden-test run of the scenario, with its counts and its failing case.
    const versions = real.SCENARIO_B.flatMap(({ event }) => {
      if (event.kind !== 'judged' || !event.result) return [];
      const fail = event.result.shortestFail;
      return [[
        event.version, event.result.passed, event.result.total, event.result.tooSlow,
        fail ? `${fail.input}: expected ${fail.expected}, got ${fail.got}` : null,
      ]];
    });
    expect(versions.map((v) => v[0])).toEqual([1, 2, 3]);
    expect(versions[1]?.[4]).toBe('"abba": expected 2, got 3');
    expect(report?.solutions.map((v) => [v.version, v.passed, v.total, v.tooSlow, v.firstFail])).toEqual(versions);
    expect(report?.solutions[2]?.label).toBe('Sliding window with last-seen indexes · O(n) time, O(k) space');
    expect(report?.hintsUsed).toBe(1);
    expect(report?.followUps).toEqual([
      'What if the string came in as a stream, too large to keep in memory?',
      'If the input were only lowercase English letters, could you use less memory?',
    ]);
    expect(report?.checklist.every((row) => row.state !== null)).toBe(true);
    const score = Object.fromEntries((report?.scores ?? []).map((s) => [s.dimension, s.score]));
    expect(score).toMatchObject({ clarify: 4, solve: 3, code: 3, verify: 3 });
  });
});
