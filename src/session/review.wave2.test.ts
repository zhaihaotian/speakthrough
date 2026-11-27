// Wave 2 outsider review: each test here describes a way the first version of the module could
// be broken (races, slow or failing dependencies, model output that breaks a house rule).

import { describe, expect, it } from 'vitest';
import { setup } from './testkit/harness';
import { judgeResult, runResult } from './testkit/problem';

describe('review: a runner that never answers', () => {
  it('hidden tests that hang do not freeze the interview: the version is saved untested and life goes on', async () => {
    const h = setup();
    await h.start();
    h.policy.on('doneButton', { effects: ['judge'] });
    h.runner.judge = () => new Promise(() => {});

    h.actions.done();
    await h.settle();
    expect(h.view().judging).toBe(true);
    // The judge runs in the background: the candidate's turn is answered meanwhile.
    await h.say('is it still running');
    expect(h.policy.count('turn')).toBe(1);

    // Four tests at 4 s, the large one twice at 10 s, and the time Python may need to load.
    await h.clock.advance(4 * 4000 + 2 * 10_000 + 195_000);

    expect(h.view()).toMatchObject({ judging: false, version: 1 });
    expect(h.policy.events.find((e) => e.kind === 'judged')).toMatchObject({ version: 1, result: null });
    expect(h.systemLines().at(-1)).toContain('could not run in this browser (Python did not answer in time), so v1 was saved untested');
  });

  it('a Run that hangs gives the button back and says what happened', async () => {
    const h = setup();
    await h.start();
    h.runner.run = () => new Promise(() => {});
    const running = h.actions.run();
    await h.clock.advance(3 * 4000 + 195_000);
    await running;
    expect(h.view().running).toBe(false);
    expect(h.view().runResult).toMatchObject({ cases: [], fatal: 'Python could not run here: Python did not answer in time' });

    // The next Run works again.
    h.runner.run = async () => runResult();
    await h.actions.run();
    await h.settle();
    expect(h.view().runResult).toEqual(runResult());
  });

  it("says why Python is not there in the runner's own plain words", async () => {
    const h = setup();
    await h.start();
    h.policy.on('doneButton', { effects: ['judge'] });
    h.runner.lastError = 'Python could not be downloaded. Check your connection.';
    h.runner.runOutcome = new Error('RunnerError: init failed (code 3)');
    h.runner.judgeOutcomes = [new Error('RunnerError: init failed (code 3)')];

    await h.actions.run();
    expect(h.view().runResult?.fatal).toBe('Python could not run here: Python could not be downloaded. Check your connection.');
    h.actions.done();
    await h.settle();
    expect(h.systemLines().at(-1)).toContain('(Python could not be downloaded. Check your connection.)');
  });
});

describe('review: a version the runner could not test is not held against the candidate', () => {
  it('is listed as not tested in the report', async () => {
    const h = setup();
    await h.start();
    h.policy.on('doneButton', { effects: ['judge'] });
    h.policy.on('endPressed', { effects: ['finish'] });
    h.runner.judgeOutcomes = [judgeResult(), new Error('worker crashed')];
    h.actions.done();
    await h.settle();
    h.actions.setCode('def longest_run(s):\n    return len(set(s))\n');
    h.actions.done();
    await h.settle();
    h.actions.end();
    await h.settle();

    const report = h.view().report.report;
    expect(report?.solutions.map((v) => [v.version, v.total, v.firstFail])).toEqual([[1, 12, null], [2, 0, 'not tested: worker crashed']]);
  });
});

describe('review: replays', () => {
  it('a replay rate that is not a sensible number plays at normal speed', async () => {
    const h = setup();
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    await h.start();
    const id = h.view().lines[0]?.id ?? '';
    for (const rate of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) h.actions.replay(id, rate);
    await h.settle();
    expect(h.speaker.spoken.slice(1).map((s) => s.opts)).toEqual([{}, {}, {}, {}]);
    h.actions.replay(id, 0.1);
    await h.settle();
    expect(h.speaker.spoken.at(-1)?.opts).toEqual({ rate: 0.5 });
  });
});

describe('review: English help stays private, whatever the wording', () => {
  it('Chinese typed into the message box goes to the coach, not to the interviewer or a model', async () => {
    const h = setup();
    await h.start();
    h.ai.on('howToSay', () => ({ say: 'The left edge cannot jump back.', alts: [] }));
    h.actions.say('左边界不能往回跳');
    await h.settle();

    expect(h.view().lines).toEqual([]);
    expect(h.policy.count('turn')).toBe(0);
    expect(h.ai.tasks()).toEqual(['howToSay']);
    expect(h.ai.callsOf('howToSay')[0]?.input.zh).toBe('左边界不能往回跳');
    expect(h.view().tips).toMatchObject([{ kind: 'howto', zh: '左边界不能往回跳' }]);

    // A sentence that is mostly English is an ordinary turn.
    await h.say('what does 子串 mean here');
    expect(h.policy.count('turn')).toBe(1);
  });

  it('a Chinese-help key that is never released gives the microphone back after half a minute', async () => {
    const h = setup();
    await h.start();
    h.actions.zhBegin();
    await h.settle();
    expect(h.view().mic).toBe('zh');

    await h.clock.advance(30_000);
    expect(h.view().mic).toBe('listening');

    // A normal press and release leaves no timer behind to cut the next one short.
    h.actions.zhBegin();
    await h.settle();
    h.actions.zhEnd();
    await h.settle();
    h.actions.zhBegin();
    await h.clock.advance(29_000);
    expect(h.view().mic).toBe('zh');
    h.actions.zhEnd();
    await h.settle();
  });
});

describe('review: huge and odd input', () => {
  it('a very long typed message is handled like any other and reaches the report payload', async () => {
    const h = setup();
    await h.start();
    h.policy.on('endPressed', { effects: ['finish'] });
    const pasted = Array.from({ length: 2000 }, (_, i) => `word${i}`).join(' ');
    await h.say(pasted);
    expect(h.policy.turns().map((t) => t.turn.text.length)).toEqual([pasted.length]);
    // A tip is never a "You said" of the whole thing.
    h.ai.on('polishEnglish', (input) => ({ said: input.utterance, better: 'shorter', why: null }));
    await h.say(`${pasted} again`);
    expect(h.view().tips).toEqual([]);
    h.actions.end();
    await h.settle();
    expect(h.view().report.payload?.transcript.filter((t) => t.who === 'you')).toHaveLength(2);
  });

  it('a message with nothing in it, or only spaces, is not a line', async () => {
    const h = setup();
    await h.start();
    await h.say('');
    await h.say('   \n ');
    await h.say('\t');
    expect(h.view().lines).toEqual([]);
    expect(h.ai.calls).toEqual([]);
  });
});
