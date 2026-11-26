// Wave 2: the session against the changed contracts (heardAt, versions on judged/reviewed, the
// app-declared modes, the new view fields, voice prefetch, the meter's voice split).

import { describe, expect, it } from 'vitest';
import { PRIVATE_TASKS } from '@/contracts';
import type { CodeReview, TaskIO } from '@/contracts';
import { ackFollowUpLine, closingLine, goAheadLine, openingLine, selfAssessLine, wrapUpLine } from './lines';
import { createPolicy } from './policy';
import { endingLines, startLines } from './prefetch';
import { defer } from './testkit/fakes';
import { setup } from './testkit/harness';
import { TEST_PROBLEM } from './testkit/problem';

type Classified = TaskIO['classifyUtterance']['out'];
const THINKING: Classified = { category: 'thinking', also: [], time: null, space: null, edgeIds: [] };

describe('wave 2: when it was said, and when it reached the policy', () => {
  it('heardAt is the transcript line\'s time; at is the dispatch time, however long the queue was', async () => {
    const h = setup();
    await h.start();
    const gate = defer<Classified>();
    let first = true;
    h.ai.on('classifyUtterance', () => {
      if (!first) return THINKING;
      first = false;
      return gate.promise;
    });

    await h.clock.advance(10_000);
    h.speech.final('the first thing I say');
    await h.clock.advance(2000);
    h.actions.say('a second thing, typed');
    await h.clock.advance(2000);
    gate.resolve(THINKING);
    await h.settle();

    const heard = h.policy.events.flatMap((e) => (e.kind === 'utterance' ? [[e.info.text, e.heardAt, e.at]] : []));
    expect(heard).toEqual([['the first thing I say', 10, 14], ['a second thing, typed', 12, 14]]);
    expect(h.view().lines.map((l) => l.t)).toEqual([10, 12]);
  });
});

describe('wave 2: what the app declares', () => {
  it('shows whether the candidate wears headphones', () => {
    expect(setup({ headphones: true }).view().headphones).toBe(true);
    expect(setup({ headphones: false }).view().headphones).toBe(false);
  });

  it('outside cloud mode, no task that carries the candidate\'s words or code may leave the device', async () => {
    const h = setup();
    await h.start();
    h.ai.on('classifyUtterance', () => ({ ...THINKING, category: 'approach' }));
    h.policy.on('utterance', { move: 'hint', say: 'A hint.', rephrase: 'hint', hintLevel: 2 });
    h.policy.on('utterance', { move: 'answer', say: 'Okay.', rephrase: 'reply', effects: ['answerQuestion'] }, { once: true });
    h.policy.on('doneButton', { effects: ['judge', 'pickFollowUp'], followUp: { candidates: [0, 1], verbalOnly: false } });
    h.policy.on('judged', { effects: ['review'] });
    h.policy.on('endPressed', { effects: ['finish'] });

    await h.hear('I would keep a window and move its left side.');
    await h.hear('I am not sure how to go on from here.');
    h.actions.zhText('how do you say move it back');
    h.actions.done();
    await h.settle();
    h.actions.end();
    await h.settle();
    h.actions.confirmReport();
    await h.settle();

    const asked = new Set(h.ai.tasks());
    // refineTurn runs only in lead mode (src/session/lead/lead.test.ts); this is the rule policy.
    for (const task of PRIVATE_TASKS.filter((t) => t !== 'refineTurn')) expect(asked.has(task), task).toBe(true);
    for (const call of h.ai.calls) {
      // Wave 12: howToSay is cloud-first (SPOKEN_TEXT_TASKS, not private); coachTurns leaves only
      // with the report upload approved (RunOpts.consented), as here.
      const mayLeave = call.task === 'reviewCode' || call.task === 'finalReport' || call.task === 'howToSay'
        || (call.task === 'coachTurns' && call.opts?.consented === true);
      expect(call.opts?.deviceOnly === true, call.task).toBe(!mayLeave);
    }
    expect(h.ai.callsOf('coachTurns')[0]?.opts?.consented).toBe(true);
  });

  it('in cloud mode nothing is device-only (wave 12: howToSay is cloud-first too)', async () => {
    const h = setup({ onDevice: 'unavailable', cloudMode: true });
    h.ai.source = 'cloud';
    await h.start();
    await h.hear('I would keep a window and move its left side.');
    h.actions.zhText('how do you say move it back');
    await h.settle();
    expect(h.ai.callsOf('classifyUtterance')[0]?.opts?.deviceOnly).toBeUndefined();
    expect(h.ai.callsOf('polishEnglish')[0]?.opts?.deviceOnly).toBeUndefined();
    expect(h.ai.callsOf('howToSay')[0]?.opts?.deviceOnly).toBeUndefined();
  });
});

describe('wave 2: wrapping up', () => {
  it('view.wrapUp turns true with the self-assessment and stays true; End then goes straight to the report', async () => {
    const h = setup();
    await h.start();
    expect(h.view().wrapUp).toBe(false);
    await h.hear('still working on it');
    expect(h.view().wrapUp).toBe(false);

    h.policy.on('tick', { move: 'selfAssess', say: "We're out of time, so let's stop here. How do you think it went?" }, { once: true });
    await h.clock.advance(1000);
    expect(h.view().wrapUp).toBe(true);
    await h.hear('I think it went fine.');
    expect(h.view().wrapUp).toBe(true);

    // The button now reads "Skip to report": one press is enough, whatever the policy's own phase says.
    h.actions.end();
    expect(h.view().status).toBe('finishing');
    expect(h.policy.count('endPressed')).toBe(0);
  });

  it('follows the policy\'s phase as well as its moves', async () => {
    const h = setup();
    await h.start();
    h.policy.state = { ...h.policy.state, phase: 'wrapUp' };
    await h.hear('anything at all');
    expect(h.view().wrapUp).toBe(true);
  });
});

describe('wave 2: fetching the voice ahead', () => {
  it('asks for the opening and the usual go-ahead at the Start click, before the microphone has answered', async () => {
    const h = setup();
    h.speech.startGate = defer<void>();
    const starting = h.actions.start();
    await h.settle();
    expect(h.view().status).toBe('preparing');
    expect(h.speaker.prefetched).toEqual([[openingLine(TEST_PROBLEM.spoken, 45 * 60), goAheadLine()]]);
    expect(h.speaker.spoken).toEqual([]);
    h.speech.startGate.resolve();
    await starting;
  });

  it('prefetches exactly the line the real interviewer opens with', async () => {
    const h = setup({ createPolicy });
    await h.start();
    expect(h.speaker.prefetched[0]?.[0]).toBe(h.speaker.texts()[0]);
    expect(h.speaker.texts()[0]).toContain("Here's the problem");

    const practice = setup({ createPolicy, style: { format: 'practice' } });
    await practice.start();
    expect(practice.speaker.prefetched[0]?.[0]).toBe(practice.speaker.texts()[0]);
  });

  it('asks for the ending once every hidden test has passed, and for nothing twice', async () => {
    const h = setup();
    await h.start();
    h.policy.on('doneButton', { effects: ['judge'] });
    h.policy.on('judged', { effects: ['review'] });
    h.actions.done();
    await h.settle();
    expect(h.speaker.prefetched.slice(1)).toEqual([[ackFollowUpLine(), selfAssessLine('finished'), wrapUpLine(), closingLine()]]);

    // The wrap-up begins: everything it needs is already on its way.
    h.policy.on('utterance', { move: 'selfAssess', say: selfAssessLine('finished') }, { once: true });
    await h.hear('I have nothing to add.');
    h.actions.done();
    await h.settle();
    expect(h.speaker.prefetched).toHaveLength(2);
  });

  it('when the wrap-up starts out of the blue, asks only for what is still to come', async () => {
    const h = setup();
    await h.start();
    h.policy.on('endPressed', { move: 'selfAssess', say: selfAssessLine('endPressed') });
    h.actions.end();
    await h.settle();
    expect(h.speaker.prefetched.at(-1)).toEqual([wrapUpLine(), closingLine()]);
    expect(endingLines(true)).toEqual([wrapUpLine(), closingLine()]);
    expect(startLines({ spoken: '' }, null)[0]).toContain('The problem is on your screen.');
  });

  it('does not ask when the voice is muted, offline, or after the session has gone', async () => {
    const muted = setup({ voiceMuted: true });
    await muted.start();
    expect(muted.speaker.prefetched).toEqual([]);

    const offline = setup({ online: false });
    await offline.start();
    expect(offline.speaker.prefetched).toEqual([]);

    const broken = setup();
    broken.speaker.prefetch = () => { throw new Error('no audio context'); };
    await broken.start();
    expect(broken.view().status).toBe('live');

    const gone = setup();
    await gone.start();
    gone.policy.on('doneButton', { effects: ['judge'] });
    gone.runner.judgeGate = defer<void>();
    gone.actions.done();
    await gone.settle();
    gone.actions.dispose();
    gone.runner.judgeGate.resolve();
    await gone.settle();
    expect(gone.speaker.prefetched).toHaveLength(1);
  });
});

describe('wave 2: the cloud review', () => {
  function doneScript(h: ReturnType<typeof setup>): void {
    h.policy.on('doneButton', { effects: ['judge'] });
    h.policy.on('judged', { effects: ['review'] });
  }

  it('shows "thinking" while the review is under way, unless the interviewer is speaking', async () => {
    const h = setup();
    await h.start();
    doneScript(h);
    const pending = defer<CodeReview>();
    h.ai.on('reviewCode', () => pending.promise);

    h.actions.done();
    await h.settle();
    expect(h.view().mic).toBe('thinking');

    h.speaker.auto = false;
    h.policy.on('utterance', { move: 'ack', say: 'Okay.' });
    await h.hear('It should be linear.');
    expect(h.view().mic).toBe('speaking');
    h.speaker.finish();
    await h.settle();
    expect(h.view().mic).toBe('thinking');

    pending.resolve({ time: 'O(n)', space: 'O(k)', optimal: true, approachId: 'window', quality: [], praise: 'Nice.' });
    await h.settle();
    expect(h.view().mic).toBe('listening');
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'reviewed', version: 1, review: { optimal: true } });
  });

  it('a question from the interviewer while the review runs hands the floor back: "listening" until it is answered', async () => {
    const h = setup();
    await h.start();
    h.policy.on('doneButton', { effects: ['judge'] });
    // "All pass → cloud review; ask only the missing part of the complexity" (the policy's step 5).
    h.policy.on('judged', { move: 'askComplexity', say: "Good. What's the time and space complexity?", effects: ['review'] });
    const pending = defer<CodeReview>();
    h.ai.on('reviewCode', () => pending.promise);
    const asked = h.policy.dispatch.bind(h.policy);
    h.policy.dispatch = (event) => {
      const decided = asked(event);
      // As the real policy does: it now waits for the answer, then for the review.
      if (event.kind === 'judged') h.policy.state = { ...h.policy.state, pending: 'complexity' };
      if (event.kind === 'utterance') h.policy.state = { ...h.policy.state, pending: null };
      return decided;
    };

    h.actions.done();
    await h.settle();
    expect(h.interviewerLines()).toEqual(["Good. What's the time and space complexity?"]);
    // The candidate has been asked something: the pill must not say the interviewer is busy.
    expect(h.view().mic).toBe('listening');

    // Answered: now the interviewer really is waiting for the review.
    await h.hear('It is linear time and constant space.');
    expect(h.view().mic).toBe('thinking');
    pending.resolve({ time: 'O(n)', space: 'O(k)', optimal: true, approachId: 'window', quality: [], praise: 'Nice.' });
    await h.settle();
    expect(h.view().mic).toBe('listening');
  });

  it('a review that never comes back is given up on: the policy hears "none" and the interview goes on', async () => {
    const h = setup();
    await h.start();
    doneScript(h);
    h.ai.on('reviewCode', () => new Promise<CodeReview>(() => {}));

    h.actions.done();
    await h.settle();
    expect(h.policy.count('reviewed')).toBe(0);
    // One pass over the two-model chain, one retry, and a margin.
    await h.clock.advance(12_000 * 3 + 5000);

    expect(h.policy.events.filter((e) => e.kind === 'reviewed')).toMatchObject([{ version: 1, review: null }]);
    expect(h.view().mic).toBe('listening');
    expect(h.ai.callsOf('reviewCode')[0]?.opts?.signal?.aborted).toBe(true);
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'cloud', what: 'Complexity check (no answer)' });

    h.policy.on('endPressed', { effects: ['finish'] });
    h.actions.end();
    await h.settle();
    h.actions.declineReport();
    await h.settle();
    expect(h.view().report.report?.cloudNote).toContain('a complexity check of v1 that got no answer and may not have arrived');
  });
});

describe('wave 2: the voice is not cloud inference, but it is in the privacy log', () => {
  it('logs the cloud voice once, the first time it reads a line, and never for the browser voice', async () => {
    const h = setup();
    h.speaker.voice = 'cloud';
    h.policy.on('start', { move: 'opening', say: 'Hi, thanks for joining.' });
    h.policy.on('utterance', { move: 'ack', say: 'Okay.' });
    await h.start();
    await h.hear('hello there');

    expect(h.view().privacyLog.filter((e) => e.what === 'Interviewer voice')).toEqual([{
      t: 0, where: 'cloud', what: 'Interviewer voice', data: "the text of the interviewer's lines (read aloud by a cloud voice)",
    }]);
    // Reading lines aloud is not a cloud model call about the candidate.
    expect(h.view().meter.cloud).toBe(0);

    const local = setup();
    local.policy.on('start', { move: 'opening', say: 'Hi.' });
    await local.start();
    expect(local.view().privacyLog.some((e) => e.what === 'Interviewer voice')).toBe(false);
  });

  it('a line that was only fetched ahead also went to the cloud voice: the meter proves it, the log says it', async () => {
    const h = setup();
    await h.start();
    expect(h.view().privacyLog.some((e) => e.what === 'Interviewer voice')).toBe(false);
    h.meter.record({ t: 0, task: 'speak', source: 'cloud', latencyMs: 800, ok: true });

    expect(h.view().meter).toMatchObject({ voice: 1, cloud: 0 });
    expect(h.view().privacyLog.filter((e) => e.what === 'Interviewer voice')).toHaveLength(1);
    h.meter.record({ t: 1, task: 'speak', source: 'cloud', latencyMs: 700, ok: true });
    expect(h.view().privacyLog.filter((e) => e.what === 'Interviewer voice')).toHaveLength(1);

    h.policy.on('endPressed', { effects: ['finish'] });
    h.actions.end();
    await h.settle();
    h.actions.declineReport();
    await h.settle();
    const report = h.view().report.report;
    expect(report?.hybrid).toMatchObject({ voice: 2, cloud: 0 });
    expect(report?.cloudNote).toContain("Sent to the cloud: the text of the interviewer's lines, to be read aloud by a cloud voice.");
  });
});
