import { describe, expect, it } from 'vitest';
import type { CodeReview, TaskIO } from '@/contracts';
import { answered, defer } from './testkit/fakes';
import { setup } from './testkit/harness';
import { judgeResult, runResult } from './testkit/problem';

const ABBA = { label: '"abba"', expected: '2', got: '3', edgeId: 'left-backwards' };

/** A policy script for "I'm done": judge, then review when everything passed. */
function doneScript(h: ReturnType<typeof setup>): void {
  h.policy.on('doneButton', { effects: ['judge'], note: "I'm done · hidden tests ran silently in your browser" });
  h.policy.on('judged', { effects: ['review'] });
}

describe('code: Run', () => {
  it('runs the examples and the custom inputs, shows the result and tells the policy', async () => {
    const h = setup();
    await h.start();
    h.actions.addCustomInput(' "" ');
    h.actions.addCustomInput('""');
    h.actions.addCustomInput('"abc"');
    h.actions.removeCustomInput(1);
    h.actions.removeCustomInput(7);
    expect(h.view().customInputs).toEqual(['""']);
    h.actions.setCode('def longest_run(s):\n    return 5\n');

    const running = h.actions.run();
    expect(h.view().running).toBe(true);
    await running;
    await h.settle();

    expect(h.runner.runs).toEqual([{ code: 'def longest_run(s):\n    return 5\n', customInputs: ['""'] }]);
    expect(h.view()).toMatchObject({ running: false, runResult: runResult() });
    // The edit is reported before the run, so the policy knows the run covers it.
    expect(h.policy.kinds()).toEqual(['start', 'codeChanged', 'run']);
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'run', ok: true });
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'device', what: 'Run', data: 'your code' });
  });

  it('reports a failing example as not ok, and a broken runner as a message instead of a run', async () => {
    const h = setup();
    await h.start();
    h.runner.runOutcome = runResult(false);
    await h.actions.run();
    await h.settle();
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'run', ok: false });

    h.runner.runOutcome = new Error('Pyodide failed to load');
    await h.actions.run();
    await h.settle();
    expect(h.policy.count('run')).toBe(1);
    expect(h.view().runResult).toMatchObject({ cases: [], fatal: 'Python could not run here: Pyodide failed to load' });
    expect(h.view().running).toBe(false);
  });

  it('does nothing when the style does not allow running code', async () => {
    const h = setup({ style: { allowRun: false } });
    await h.start();
    await h.actions.run();
    expect(h.runner.runs).toEqual([]);
  });

  it('follows the runner status', async () => {
    const h = setup();
    expect(h.view().runner).toBe('ready');
    h.runner.setStatus('running');
    expect(h.view().runner).toBe('running');
  });
});

describe("code: I'm done", () => {
  it('judges silently, saves a version with the counts, and tells the policy what the tests found', async () => {
    const h = setup();
    await h.start();
    doneScript(h);
    h.runner.judgeOutcomes = [judgeResult({ fail: ABBA })];
    h.actions.setCode('def longest_run(s):\n    return 3\n');
    await h.clock.advance(15_000);

    h.actions.done();
    await h.settle();

    expect(h.runner.judged).toEqual(['def longest_run(s):\n    return 3\n']);
    expect(h.policy.events.find((e) => e.kind === 'judged')).toEqual({
      kind: 'judged', at: 15, version: 1,
      result: {
        passed: 11, total: 12, allPassed: false, tooSlow: false, error: null, crashed: 0,
        shortestFail: { input: '"abba"', expected: '2', got: '3', edgeId: 'left-backwards', crash: null },
      },
    });
    expect(h.view()).toMatchObject({ version: 1, judging: false });
    expect(h.systemLines()).toEqual(["I'm done · hidden tests ran silently in your browser"]);

    h.policy.on('endPressed', { effects: ['finish'] });
    h.actions.end();
    await h.settle();
    expect(h.view().report.payload?.solutions).toEqual([{
      version: 1, atSec: 15, code: 'def longest_run(s):\n    return 3\n', passed: 11, total: 12, tooSlow: false,
      firstFail: '"abba": expected 2, got 3',
    }]);
  });

  it('keeps hidden-test results out of the view unless the demo panels are on', async () => {
    const h = setup({ debug: false });
    await h.start();
    doneScript(h);
    h.actions.done();
    await h.settle();
    expect(h.view().debug).toMatchObject({ enabled: false, lastJudge: null, notes: null });

    h.actions.setDebug(true);
    expect(h.view().debug.lastJudge).toEqual(judgeResult());
    expect(h.view().debug.notes).toBe(h.deps.problem.hidden);
    h.actions.setDebug(false);
    expect(h.view().debug).toMatchObject({ enabled: false, lastJudge: null, notes: null });

    const demo = setup({ debug: true });
    await demo.start();
    doneScript(demo);
    demo.actions.done();
    await demo.settle();
    expect(demo.view().debug.lastJudge).toEqual(judgeResult());
  });

  it('sends code to the cloud review only after every hidden test passes', async () => {
    const h = setup();
    await h.start();
    doneScript(h);
    h.runner.judgeOutcomes = [judgeResult({ fail: ABBA }), judgeResult()];

    h.actions.done();
    await h.settle();
    // The scripted policy asked for a review anyway; the controller refuses and reports "no review".
    expect(h.ai.tasks()).not.toContain('reviewCode');
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'reviewed', version: 1, review: null });
    expect(h.view().privacyLog.some((e) => e.where === 'cloud')).toBe(false);

    h.actions.setCode('def longest_run(s):\n    return 2\n');
    h.actions.done();
    await h.settle();

    const review = h.ai.callsOf('reviewCode');
    expect(review).toHaveLength(1);
    expect(review[0]?.input).toEqual({
      statement: h.deps.problem.statement,
      entry: 'def longest_run(s: str) -> int',
      code: 'def longest_run(s):\n    return 2\n',
      approaches: [
        { id: 'brute', name: 'brute force', time: 'O(n^2)', space: 'O(k)', tier: 'brute' },
        { id: 'window', name: 'sliding window', time: 'O(n)', space: 'O(k)', tier: 'optimal' },
      ],
    });
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'reviewed', version: 2, review: { optimal: true, approachId: 'window' } });
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'cloud', what: 'Complexity check', data: 'your code + the problem' });
    expect(h.systemLines().at(-1)).toBe('Your code and the problem were sent to the cloud for a complexity check');
    expect(h.view().version).toBe(2);
  });

  it('skips the cloud review when offline and tells the policy there is none', async () => {
    const h = setup({ online: false });
    await h.start();
    doneScript(h);
    h.actions.done();
    await h.settle();

    expect(h.ai.tasks()).not.toContain('reviewCode');
    expect(h.policy.kinds()).toEqual(['start', 'doneButton', 'judged', 'reviewed']);
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'reviewed', review: null });
    expect(h.view().privacyLog.some((e) => e.where === 'cloud')).toBe(false);
  });

  it('reports a failed cloud review as none, and does not block the interview while it runs', async () => {
    const h = setup();
    await h.start();
    doneScript(h);
    const pending = defer<CodeReview>();
    h.ai.on('reviewCode', () => pending.promise);
    h.policy.on('utterance', { tag: 'complexity' });

    h.actions.done();
    await h.settle();
    expect(h.policy.count('reviewed')).toBe(0);
    await h.hear('The space is O(k).');
    await h.clock.advance(2000);
    expect(h.policy.kinds()).toEqual(['start', 'doneButton', 'judged', 'utterance']);
    expect(h.policy.count('tick')).toBeGreaterThan(0);

    // Nothing is logged while the outcome is unknown.
    expect(h.view().privacyLog.some((e) => e.where === 'cloud')).toBe(false);

    pending.reject(new Error('503'));
    await h.settle();
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'reviewed', review: null });
    // No answer: the code may or may not have arrived, and the log says so instead of guessing.
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'cloud', what: 'Complexity check (no answer)', data: 'your code + the problem' });
    expect(h.systemLines().some((l) => /sent to the cloud/.test(l))).toBe(false);
  });

  it('treats a review of the wrong shape as no review', async () => {
    const h = setup();
    await h.start();
    doneScript(h);
    h.ai.on('reviewCode', () => ({ verdict: 'looks fine' } as unknown as CodeReview));
    h.actions.done();
    await h.settle();
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'reviewed', review: null });
  });

  it('labels versions: from the described approach first, from the cloud review when it arrives', async () => {
    const h = setup();
    await h.start();
    doneScript(h);
    h.policy.on('endPressed', { effects: ['finish'] });
    h.policy.state = { ...h.policy.state, approach: { id: 'brute', quality: 'brute' } };
    h.runner.judgeOutcomes = [judgeResult({ tooSlow: true }), judgeResult({ fail: ABBA }), judgeResult()];
    h.ai.on('reviewCode', (input: TaskIO['reviewCode']['in']) => (input.code.includes('v3')
      ? { time: 'O(n)', space: 'O(k)', optimal: true, approachId: 'window', quality: [], praise: 'Nice.' }
      : { time: 'O(n^2)', space: 'O(k)', optimal: false, approachId: 'brute', quality: [], praise: 'Okay.' }));

    h.actions.setCode('# v1');
    h.actions.done();
    await h.settle();
    h.policy.state = { ...h.policy.state, approach: { id: 'window', quality: 'optimal' } };
    h.actions.setCode('# v2');
    h.actions.done();
    await h.settle();
    h.actions.setCode('# v3');
    h.actions.done();
    await h.settle();
    expect(h.view().version).toBe(3);

    h.actions.end();
    await h.settle();
    const versions = h.persisted.at(-1)?.versions ?? [];
    expect(versions.map((v) => [v.version, v.code, v.passed, v.total, v.tooSlow, v.firstFail, v.label])).toEqual([
      [1, '# v1', 12, 12, true, null, 'Brute force · O(n²) time, O(k) space'],
      [2, '# v2', 11, 12, false, '"abba": expected 2, got 3', 'Sliding window · O(n) time, O(k) space'],
      [3, '# v3', 12, 12, false, null, 'Sliding window · O(n) time, O(k) space'],
    ]);
    // v1 and v3 passed every test, so both were reviewed; v2 failed and never left the device.
    expect(h.ai.callsOf('reviewCode').map((c) => c.input.code)).toEqual(['# v1', '# v3']);
  });

  it('does not claim an optimal label for a version the tests found too slow', async () => {
    const h = setup({ online: false });
    await h.start();
    doneScript(h);
    h.policy.on('endPressed', { effects: ['finish'] });
    h.policy.state = { ...h.policy.state, approach: { id: 'window', quality: 'optimal' } };
    h.runner.judgeOutcomes = [judgeResult({ tooSlow: true })];
    h.actions.done();
    await h.settle();
    h.actions.end();
    await h.settle();
    expect(h.persisted.at(-1)?.versions[0]).toMatchObject({ tooSlow: true, label: null });
  });

  it('a spoken "I am done" goes the same way, and the line the tests lead to is spoken', async () => {
    const h = setup();
    await h.start();
    h.ai.on('classifyUtterance', () => ({ category: 'done', also: [], time: null, space: null, edgeIds: [] }));
    h.policy.on('utterance', { effects: ['judge'], tag: 'done coding', note: 'tests ran' });
    h.policy.on('judged', { move: 'askFailingInput', say: 'What does your code return for "abba"?' });
    h.runner.judgeOutcomes = [judgeResult({ fail: ABBA })];

    await h.hear("I think I'm done.");

    expect(h.transcript()).toEqual([
      "you: I think I'm done.",
      'system: tests ran',
      'interviewer: What does your code return for "abba"?',
    ]);
    // The judged decision carries no tag: the candidate's line keeps "done coding".
    expect(h.view().lines[0]?.tag).toBe('done coding');
    expect(h.interviewerLines().some((l) => /wrong/i.test(l))).toBe(false);
  });

  it('ignores a second press while the tests are still running', async () => {
    const h = setup();
    await h.start();
    doneScript(h);
    h.runner.judgeGate = defer<void>();
    h.actions.done();
    h.actions.done();
    await h.settle();
    expect(h.view().judging).toBe(true);
    h.actions.done();
    h.runner.judgeGate.resolve();
    await h.settle();
    expect(h.runner.judged).toHaveLength(1);
    expect(h.view()).toMatchObject({ version: 1, judging: false });
  });

  it('reports a syntax error and a broken runner without pretending tests ran', async () => {
    const h = setup();
    await h.start();
    doneScript(h);
    h.policy.on('endPressed', { effects: ['finish'] });
    h.runner.judgeOutcomes = [
      judgeResult({ fatal: 'Traceback\n  File "solution.py", line 3\nSyntaxError: invalid syntax' }),
      new Error('worker crashed'),
    ];

    h.actions.done();
    await h.settle();
    expect(h.policy.events.at(-2)).toMatchObject({ kind: 'judged', result: { error: expect.stringContaining('SyntaxError'), allPassed: false } });

    // The runner itself broke: that is not the candidate's code failing. The policy is told that
    // there is no result (null), the transcript says what happened, and the version is kept, untested.
    h.actions.done();
    await h.settle();
    expect(h.policy.events.filter((e) => e.kind === 'judged').at(-1)).toEqual({ kind: 'judged', at: 0, version: 2, result: null });
    expect(h.systemLines().at(-1)).toBe(
      "The hidden tests could not run in this browser (worker crashed), so v2 was saved untested. You can say “I'm done” again to retry.",
    );
    // The scripted policy asks for a review after every judge; without a passing run there is none.
    expect(h.ai.tasks()).not.toContain('reviewCode');
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'reviewed', version: 2, review: null });
    expect(h.view()).toMatchObject({ version: 2, judging: false });

    h.actions.end();
    await h.settle();
    expect(h.persisted.at(-1)?.versions.map((v) => v.firstFail)).toEqual([
      'did not run: SyntaxError: invalid syntax',
      'not tested: worker crashed',
    ]);
  });
});

describe('code: edits', () => {
  it('tells the policy about edits at most every two seconds, and always about the last one', async () => {
    const h = setup();
    await h.start();
    h.actions.setCode('a = 1\n');
    await h.settle();
    expect(h.policy.count('codeChanged')).toBe(1);

    h.actions.setCode('a = 1\nb = 2\n');
    h.actions.setCode('a = 1\nb = 2\n\nc = 3\n');
    await h.clock.advance(1900);
    expect(h.policy.count('codeChanged')).toBe(1);
    await h.clock.advance(100);
    expect(h.policy.count('codeChanged')).toBe(2);
    expect(h.policy.events.filter((e) => e.kind === 'codeChanged').at(-1)).toMatchObject({ lines: 3, chars: 19, at: 2 });

    // Setting the same text again is not an edit.
    h.actions.setCode('a = 1\nb = 2\n\nc = 3\n');
    await h.clock.advance(5000);
    expect(h.policy.count('codeChanged')).toBe(2);
  });

  it('accepts edits before the interview starts without telling the policy', async () => {
    const h = setup();
    h.actions.setCode('x = 1');
    expect(h.view().code).toBe('x = 1');
    await h.start();
    expect(h.policy.count('codeChanged')).toBe(0);
  });

  it('uses the model answer source for a follow-up whose lead-in is the cloud review praise', async () => {
    const h = setup();
    await h.start();
    doneScript(h);
    h.ai.on('reviewCode', () => answered({
      time: 'O(n)', space: 'O(k)', optimal: true, approachId: 'window', quality: [], praise: "Nice, that's clean.",
    }, { source: 'cloud', latencyMs: 3000 }));
    h.policy.on('reviewed', {
      move: 'followUp', say: "Nice, that's clean.", effects: ['pickFollowUp'], followUp: { candidates: [0, 1], verbalOnly: false },
    });

    h.actions.done();
    await h.settle();

    expect(h.view().lines.at(-1)).toMatchObject({
      who: 'interviewer', source: 'cloud', latencyMs: 3000,
      text: "Nice, that's clean. What if each character may appear at most twice?",
    });
  });
});
