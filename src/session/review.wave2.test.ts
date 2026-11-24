// Wave 2 outsider review: each test here describes a way the first version of the module could
// be broken (races, slow or failing dependencies, model output that breaks a house rule).

import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { quotesProgramError } from './effects';
import { scoreLocally } from './localScores';
import { answered, defer } from './testkit/fakes';
import { setup } from './testkit/harness';
import { judgeResult, runResult } from './testkit/problem';

type Classified = TaskIO['classifyUtterance']['out'];
const taken = (category: Classified['category']): Classified => ({ category, also: [], time: null, space: null, edgeIds: [] });

describe('review: the microphone permission prompt', () => {
  it('a click on the pill while the prompt is still open does not leave the microphone muted', async () => {
    const h = setup();
    h.speech.startGate = defer<void>();
    const starting = h.actions.start();
    // The prompt stays unanswered until the interview gives up waiting for it and starts anyway.
    await h.clock.advance(5000 + 45_000 + 300);
    await starting;
    expect(h.view()).toMatchObject({ status: 'live', mic: 'off' });

    // "Mic off": the candidate clicks it, then answers the browser's prompt.
    h.actions.toggleMic();
    h.speech.startGate.resolve();
    await h.settle();

    expect(h.speech.held).toEqual([]);
    expect(h.view().mic).toBe('listening');
    await h.hear('can you hear me now');
    expect(h.policy.count('utterance')).toBe(1);
  });

  it('logs both ways of recognising speech when a restart comes back in the other mode', async () => {
    const h = setup();
    h.policy.on('endPressed', { effects: ['finish'] });
    await h.start();
    expect(h.view().privacyLog.map((e) => e.where)).toEqual(['device']);

    // The recogniser stops, and the next start has to use the browser's online service.
    h.speech.setState('error');
    h.speech.local = false;
    h.actions.toggleMic();
    await h.settle();
    expect(h.view().speechLocal).toBe(false);
    expect(h.view().privacyLog.filter((e) => e.what === 'Speech → text').map((e) => e.where)).toEqual(['device', 'cloud']);

    h.actions.end();
    await h.settle();
    h.actions.declineReport();
    await h.settle();
    const note = h.view().report.report?.cloudNote ?? '';
    expect(note).not.toContain('never uploaded');
    expect(note).toContain("by your browser's online speech service for the rest");
  });
});

describe('review: a runner that never answers', () => {
  it('hidden tests that hang do not freeze the interview: the version is saved untested and life goes on', async () => {
    const h = setup();
    await h.start();
    h.policy.on('doneButton', { effects: ['judge'] });
    h.runner.judge = () => new Promise(() => {});

    h.actions.done();
    await h.settle();
    expect(h.view().judging).toBe(true);
    await h.hear('is it still running');
    expect(h.policy.count('utterance')).toBe(0);

    // Four tests at 4 s, the large one twice at 10 s, and the time Python may need to load.
    await h.clock.advance(4 * 4000 + 2 * 10_000 + 195_000);

    expect(h.view()).toMatchObject({ judging: false, version: 1 });
    expect(h.policy.events.find((e) => e.kind === 'judged')).toMatchObject({ version: 1, result: null });
    expect(h.systemLines().at(-1)).toContain('could not run in this browser (Python did not answer in time), so v1 was saved untested');
    expect(h.policy.utterances().map((u) => u.text)).toEqual(['is it still running']);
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
    expect(h.policy.count('run')).toBe(0);

    // The next Run works again.
    h.runner.run = async () => runResult();
    await h.actions.run();
    await h.settle();
    expect(h.view().runResult).toEqual(runResult());
    expect(h.policy.count('run')).toBe(1);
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
  it('does not count as a failed version in the on-device scores or the summary', async () => {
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
    h.actions.declineReport();
    await h.settle();

    const report = h.view().report.report;
    expect(report?.solutions.map((v) => [v.version, v.total, v.firstFail])).toEqual([[1, 12, null], [2, 0, 'not tested: worker crashed']]);
    const code = report?.scores.find((s) => s.dimension === 'code');
    expect(code).toMatchObject({ score: 4, evidence: 'v1 passed all 12 hidden tests on the first try.' });
    expect(report?.summary).toContain('v1 passed all 12 hidden tests. A later version could not be tested in this browser.');
  });

  it('with nothing tested at all, says that the tests could not run instead of "0 of 0 passed"', () => {
    const untested = { version: 1, atSec: 50, code: '', passed: 0, total: 0, tooSlow: false, firstFail: 'not tested: worker crashed', label: null };
    const scores = scoreLocally({ checklist: { hintsUsed: 0, stuckSec: 0 }, versions: [untested], lines: [], durationSec: 600 });
    expect(scores.find((s) => s.dimension === 'code')).toEqual({
      dimension: 'code', score: 2, atSec: 50,
      evidence: 'The hidden tests could not run in this browser, so your code was saved but not tested.',
    });
  });
});

describe('review: what the cloud voice is given', () => {
  it("never reads out an error message from the candidate's own code: that line gets the device voice", async () => {
    const h = setup();
    h.speaker.voice = 'cloud';
    await h.start();
    const error = 'Traceback (most recent call last):\n  File "solution.py", line 4\nNameError: name \'last_seen\' is not defined';
    h.runner.judgeOutcomes = [judgeResult({ fatal: error })];
    h.policy.on('doneButton', { effects: ['judge'] });
    h.policy.on('judged', {
      move: 'pointAtBug', say: "I don't think this runs as written. Here's the error: NameError: name 'last_seen' is not defined.",
    });

    h.actions.done();
    await h.settle();
    const spoken = h.speaker.spoken.at(-1);
    expect(spoken?.text).toContain("name 'last_seen' is not defined");
    expect(spoken?.opts).toEqual({ localOnly: true });

    // Replaying it, by button or by "could you repeat that", stays on the device too.
    const id = h.view().lines.findLast((l) => l.who === 'interviewer')?.id ?? '';
    h.actions.replay(id, 0.8);
    await h.settle();
    expect(h.speaker.spoken.at(-1)?.opts).toEqual({ rate: 0.8, localOnly: true });
    h.policy.on('utterance', { move: 'repeat', replayRate: 1 });
    await h.hear('Sorry, could you repeat that?');
    expect(h.speaker.spoken.at(-1)).toMatchObject({ text: spoken?.text, opts: { localOnly: true } });

    // Lines without a piece of the program go to the usual voice.
    h.policy.on('utterance', { move: 'ack', say: 'Okay.' });
    await h.hear('let me look at that');
    expect(h.speaker.spoken.at(-1)).toEqual({ text: 'Okay.', opts: {} });
  });

  it("a model-written line that quotes the candidate's code or words is spoken by the device voice", async () => {
    const h = setup();
    h.speaker.voice = 'cloud';
    await h.start();
    h.actions.setCode('def longest_run(s):\n    last_seen = {}\n    for i, ch in enumerate(s):\n        last_seen[ch] = i\n');
    h.policy.on('utterance', { move: 'hint', say: 'What has to happen to your range when you see a repeat?', rephrase: 'hint', hintLevel: 2 }, { once: true });
    h.ai.on('pickHint', () => ({ text: 'Look at how you update last_seen when a character repeats.' }));
    await h.hear('I am stuck on the repeat.');
    expect(h.speaker.spoken.at(-1)).toEqual({ text: 'Look at how you update last_seen when a character repeats.', opts: { localOnly: true } });

    h.policy.on('utterance', { move: 'pushOptimize', say: 'That works. Can you do better?', rephrase: 'reply' }, { once: true });
    h.ai.on('interviewerReply', () => ({ text: 'So you would scan from every index again. Can you do better?' }));
    await h.hear('Then I would scan from every index again to check.');
    expect(h.speaker.spoken.at(-1)?.opts).toEqual({ localOnly: true });
    // A replay of that line stays on the device as well.
    const id = h.view().lines.findLast((l) => l.who === 'interviewer')?.id ?? '';
    h.actions.replay(id, 0.8);
    await h.settle();
    expect(h.speaker.spoken.at(-1)?.opts).toEqual({ rate: 0.8, localOnly: true });

    h.policy.on('utterance', { move: 'answer', effects: ['answerQuestion'] }, { once: true });
    h.ai.on('answerClarification', () => ({ answer: 'Yes, "aAbB" counts as four different characters.' }));
    await h.hear('Is aAbB four different characters, so case matters?');
    expect(h.speaker.spoken.at(-1)?.opts).toEqual({});

    // A rewording in its own words goes to the usual voice.
    h.policy.on('utterance', { move: 'pushOptimize', say: 'That works. Can you do better?', rephrase: 'reply' }, { once: true });
    h.ai.on('interviewerReply', () => ({ text: 'That works. Could you make it faster?' }));
    await h.hear('It checks every pair, I think.');
    expect(h.speaker.spoken.at(-1)).toEqual({ text: 'That works. Could you make it faster?', opts: {} });
  });

  it('in cloud mode, which the candidate agreed to, the same lines may use the cloud voice', async () => {
    const h = setup({ onDevice: 'unavailable', cloudMode: true });
    h.ai.source = 'cloud';
    await h.start();
    h.policy.on('utterance', { move: 'pushOptimize', say: 'That works. Can you do better?', rephrase: 'reply' });
    h.ai.on('interviewerReply', () => ({ text: 'So you would scan from every index again. Can you do better?' }));
    await h.hear('Then I would scan from every index again to check.');
    expect(h.speaker.spoken.at(-1)?.opts).toEqual({});
  });

  it('recognises a quoted error whatever the spacing, and nothing else', () => {
    const judged = (error: string | null) => ({
      kind: 'judged' as const, at: 1, version: 1,
      result: { passed: 0, total: 12, allPassed: false, tooSlow: false, error, shortestFail: null },
    });
    const event = judged('Traceback:\n   IndexError:   string index out of range');
    expect(quotesProgramError(event, 'It still does not run. The error says: IndexError: string index out of range.')).toBe(true);
    expect(quotesProgramError(event, "I don't think this runs as written. Can you check it?")).toBe(false);
    expect(quotesProgramError(judged(null), 'IndexError: string index out of range')).toBe(false);
    expect(quotesProgramError({ kind: 'judged', at: 1, version: 1, result: null }, 'anything')).toBe(false);
    expect(quotesProgramError({ kind: 'tick', at: 1 }, 'IndexError: string index out of range')).toBe(false);
  });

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

describe('review: what a reworded line may say', () => {
  it('a rewording that names the approach, or asks for the brute force to be written, is not used', async () => {
    const h = setup();
    await h.start();
    h.policy.on('utterance', { move: 'pushOptimize', say: 'That works. Can you do better?', rephrase: 'reply' });
    const replies = [
      'That works. Have you considered a sliding window?',
      'That works. Go ahead and write the brute force first.',
      'That works. Could you make it faster?',
    ];
    let n = 0;
    h.ai.on('interviewerReply', () => ({ text: replies[n++] ?? '' }));

    await h.hear('I would try every start and extend.');
    await h.hear('Then check each one again.');
    await h.hear('That is quadratic I think.');

    expect(h.interviewerLines()).toEqual([
      'That works. Can you do better?', 'That works. Can you do better?', 'That works. Could you make it faster?',
    ]);
    expect(h.view().lines.filter((l) => l.who === 'interviewer').map((l) => l.source)).toEqual(['bank', 'bank', 'on_device']);
  });

  it('a rewording that names any well-known technique the line did not is not used either', async () => {
    const h = setup();
    await h.start();
    h.policy.on('utterance', { move: 'pushOptimize', say: 'That works. Can you do better?', rephrase: 'reply' });
    h.ai.on('interviewerReply', () => ({ text: 'That works. Could a heap make it faster?' }));
    await h.hear('I would try every start and extend.');
    expect(h.interviewerLines()).toEqual(['That works. Can you do better?']);
  });

  it('a hint may name the technique only when its rung does', async () => {
    const h = setup();
    await h.start();
    const reworded = 'Have you thought about using a sliding window here?';
    h.ai.on('pickHint', () => ({ text: reworded }));
    h.policy.on('utterance', { move: 'hint', say: 'What has to happen to your range when you see a repeat?', rephrase: 'hint', hintLevel: 2 }, { once: true });
    await h.hear('I am stuck on the repeat.');
    expect(h.interviewerLines()).toEqual(['What has to happen to your range when you see a repeat?']);

    h.policy.on('utterance', { move: 'hint', say: 'Have you thought about a sliding window?', rephrase: 'hint', hintLevel: 4 }, { once: true });
    await h.hear('I am still stuck.');
    expect(h.interviewerLines().at(-1)).toBe(reworded);
  });

  it('an answer never says "wrong"', async () => {
    const h = setup();
    await h.start();
    h.policy.on('utterance', { move: 'answer', effects: ['answerQuestion'] });
    h.ai.on('answerClarification', () => answered({ answer: "No, that's wrong. It is case-sensitive." }));
    await h.hear('So upper and lower case are the same, right?');
    expect(h.interviewerLines()).toEqual(["That's up to you. Tell me what you'd assume."]);
    expect(h.view().lines.at(-1)?.source).toBe('bank');
  });
});

describe('review: English help stays private, whatever the wording', () => {
  it('a help request that the classifier recognises is never sent for a phrasing tip, and never uploaded', async () => {
    const h = setup();
    await h.start();
    h.ai.on('classifyUtterance', (input) => taken(input.utterance.includes('English word') ? 'howToSay' : 'thinking'));
    h.ai.on('polishEnglish', (input) => ({ said: input.utterance.split(' ').slice(0, 3).join(' '), better: 'something else', why: null }));
    h.policy.on('endPressed', { effects: ['finish'] });

    await h.hear("What's the English word for making the window smaller");
    expect(h.ai.tasks()).not.toContain('polishEnglish');

    h.actions.end();
    await h.settle();
    expect(JSON.stringify(h.view().report.payload)).not.toMatch(/English word|window smaller/);
  });

  it('Chinese typed into the message box goes to the coach, not to the interviewer or a model', async () => {
    const h = setup();
    await h.start();
    h.zh.translations['左边界不能往回跳'] = 'the left boundary cannot jump back';
    h.actions.say('左边界不能往回跳');
    await h.settle();

    expect(h.view().lines).toEqual([]);
    expect(h.policy.count('utterance')).toBe(0);
    expect(h.ai.tasks()).toEqual(['howToSay']);
    expect(h.ai.callsOf('howToSay')[0]?.input.english).toBe('the left boundary cannot jump back');
    expect(h.view().tips).toMatchObject([{ kind: 'howto', zh: '左边界不能往回跳' }]);

    // A sentence that is mostly English is an ordinary message.
    h.actions.say('what does 子串 mean here');
    await h.settle();
    expect(h.policy.count('utterance')).toBe(1);
  });

  it('a Chinese-help key that is never released gives the microphone back after half a minute', async () => {
    const h = setup();
    await h.start();
    h.actions.zhBegin();
    await h.settle();
    expect(h.view().mic).toBe('zh');
    expect(h.speech.held).toEqual(['zh']);

    await h.clock.advance(30_000);
    expect(h.zh.log).toEqual(['begin', 'end']);
    expect(h.speech.held).toEqual([]);
    expect(h.view().mic).toBe('listening');
    // What was heard until then is still turned into a card.
    expect(h.view().tips).toMatchObject([{ kind: 'howto', zh: '左边界只能往右移' }]);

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
    h.actions.say(pasted);
    await h.settle();
    expect(h.policy.utterances().map((u) => u.text.length)).toEqual([pasted.length]);
    // A tip is never a "You said" of the whole thing.
    h.ai.on('polishEnglish', (input) => ({ said: input.utterance, better: 'shorter', why: null }));
    h.actions.say(`${pasted} again`);
    await h.settle();
    expect(h.view().tips).toEqual([]);
    h.actions.end();
    await h.settle();
    expect(h.view().report.payload?.transcript.filter((t) => t.who === 'you')).toHaveLength(2);
  });

  it('a final with nothing in it, or only spaces, is not a line', async () => {
    const h = setup();
    await h.start();
    await h.hear('');
    await h.hear('   \n ');
    h.actions.say('\t');
    await h.settle();
    expect(h.view().lines).toEqual([]);
    expect(h.ai.calls).toEqual([]);
  });
});
