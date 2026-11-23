// The controller with the other workstreams' real parts where they are pure: the interviewer
// policy, the rule-only AI client (the app's `?fake=1` mode) and the meter. Speech, voice and
// the code runner stay fakes. Skipped while any of those modules is missing.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING, DEFAULT_STYLE } from '@/contracts';
import type { CreateFakeAiClient, CreateMeter, CreatePolicy, SessionDeps, SessionRecord, SessionStore } from '@/contracts';
import { createController } from './controller';
import { FakeClock, flush } from './testkit/clock';
import { FakeRunner } from './testkit/fakes';
import { judgeResult, TEST_PROBLEM } from './testkit/problem';
import { FakeSpeaker, FakeSpeech, FakeZh } from './testkit/speech';

interface Real {
  createPolicy: CreatePolicy;
  createFakeAiClient: CreateFakeAiClient;
  createMeter: CreateMeter;
}

async function loadReal(): Promise<Real | null> {
  try {
    const paths = ['./policy', '../ai/fake', '../telemetry/meter'];
    const [policy, ai, meter] = await Promise.all(paths.map((p) => import(/* @vite-ignore */ p) as Promise<Partial<Real>>));
    if (!policy?.createPolicy || !ai?.createFakeAiClient || !meter?.createMeter) return null;
    return { createPolicy: policy.createPolicy, createFakeAiClient: ai.createFakeAiClient, createMeter: meter.createMeter };
  } catch {
    return null;
  }
}

const real = await loadReal();

function build(parts: Real) {
  const clock = new FakeClock();
  const speech = new FakeSpeech();
  const speaker = new FakeSpeaker();
  const runner = new FakeRunner();
  const meter = parts.createMeter();
  const persisted: SessionRecord[] = [];
  const holder: { session: SessionStore | null } = { session: null };
  const ai = parts.createFakeAiClient({ meter, sessionClock: () => holder.session?.getState().elapsedSec ?? 0 });
  const deps: SessionDeps = {
    problem: TEST_PROBLEM, style: DEFAULT_STYLE, ai, speech, speaker, zh: new FakeZh(), runner, meter,
    routing: () => DEFAULT_ROUTING,
    online: () => true,
    onDevice: 'unsupported',
    persist: async (record) => { persisted.push(record); },
    now: clock.now, setInterval: clock.setInterval, clearInterval: clock.clearInterval,
  };
  // Rule-only mode sends nothing to the cloud, so the session must not present itself as cloud mode.
  const session = createController(deps, { createPolicy: parts.createPolicy, cloudMode: false });
  holder.session = session;
  const lines = (who: string) => session.getState().lines.filter((l) => l.who === who).map((l) => l.text);
  return { session, clock, speech, speaker, runner, meter, persisted, lines, view: () => session.getState() };
}

describe.skipIf(real === null)('with the real policy, the rule-only AI client and the real meter', () => {
  it('runs a whole short interview without any model, and every badge comes from the meter', async () => {
    if (!real) return;
    const h = build(real);
    await h.session.actions.start();
    await flush();
    expect(h.lines('interviewer')).toHaveLength(1);
    expect(h.lines('interviewer')[0]).toContain("Here's the problem: given a string");
    expect(h.speaker.texts()).toHaveLength(1);

    // Ctrl+Enter on what was just said: answered from the hidden facts by a rule.
    await h.clock.advance(20_000);
    h.speech.final('Can the string be empty?');
    await flush();
    h.session.actions.ask();
    await flush();
    const answers = h.lines('interviewer').slice(1);
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatch(/empty/i);
    expect(h.view().lines.find((l) => l.text === 'Can the string be empty?')?.tag).toBe('question');

    // Write something, then the two phrases the classifier's prefilter must always catch.
    await h.clock.advance(20_000);
    h.session.actions.setCode('def longest_run(s: str) -> int:\n    best = 0\n    for ch in s:\n        best += 1\n    return best\n');
    await flush();
    h.runner.judgeOutcomes = [judgeResult({ fail: { label: '"abba"', expected: '2', got: '4', edgeId: 'left-backwards' } })];
    await h.clock.advance(20_000);
    h.speech.final("I think I'm done.");
    await flush();
    expect(h.runner.judged).toHaveLength(1);
    expect(h.view().version).toBe(1);
    expect(h.lines('system')).toContain("I'm done · hidden tests ran silently in your browser");
    const afterDone = h.lines('interviewer').length;
    expect(afterDone).toBeGreaterThan(2);
    expect(h.view().privacyLog.map((e) => `${e.where}: ${e.what}`)).toEqual(['device: Speech → text', 'device: Hidden tests']);

    h.speech.final('Sorry, could you repeat that?');
    await flush();
    expect(h.lines('system').at(-1)).toBe('Replaying the last line');
    expect(h.lines('interviewer')).toHaveLength(afterDone);
    expect(h.speaker.texts().at(-1)).toBe(h.lines('interviewer').at(-1));

    // Nothing ran on a model: the meter says so, and the view shows exactly the meter.
    const meter = h.view().meter;
    expect(meter).toEqual(h.meter.snapshot());
    expect(meter.onDevice).toBe(0);
    expect(meter.cloud).toBe(0);
    expect(meter.rule).toBeGreaterThan(3);
    expect(h.view().cloudMode).toBe(false);
    for (const line of h.view().lines) {
      if (line.who === 'interviewer') expect(['bank', 'rule']).toContain(line.source);
      expect(line.text).not.toMatch(/\bwrong\b/i);
    }

    // End twice: the report flow. The rule-only client has no cloud, so the full report fails
    // honestly and the on-device report is still there.
    h.session.actions.end();
    await flush();
    h.session.actions.end();
    expect(h.view().report.state).toBe('confirm');
    h.session.actions.confirmReport();
    await flush();
    expect(h.view().report.state).toBe('error');
    h.session.actions.declineReport();
    await flush();
    const report = h.view().report.report;
    expect(report).toMatchObject({ source: 'local', hintsUsed: 0 });
    expect(report?.solutions).toMatchObject([{ version: 1, passed: 11, total: 12, firstFail: '"abba": expected 2, got 4' }]);
    expect(report?.hybrid.rule).toBe(h.meter.snapshot().rule);
    expect(report?.cloudNote).toContain('a report request you approved, which got no answer and may not have arrived');
    expect(h.persisted.at(-1)?.report).toEqual(report);

    h.session.actions.dispose();
  });
});
