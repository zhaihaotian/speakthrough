import { describe, expect, it } from 'vitest';
import { AiUnavailableError } from '@/contracts';
import type { ReportAi } from '@/contracts';
import { CLOUD_REPORT, defer } from './testkit/fakes';
import { STARTED_AT, setup } from './testkit/harness';

/** A short session that reaches the end of the interview. */
async function finished(options: Parameters<typeof setup>[0] = {}) {
  const h = setup(options);
  h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
  h.policy.on('utterance', {
    tag: 'question',
    checks: [{ item: 'clarify', state: { at: 20, by: 'candidate', detail: 'you asked' } }],
  });
  h.policy.on('doneButton', { effects: ['judge'], note: 'tests ran' });
  h.policy.on('endPressed', { move: 'ack', say: 'Thanks for your time. Your report is next.', effects: ['finish'] });
  await h.start();
  await h.clock.advance(20_000);
  await h.hear('Can the string be empty?');
  h.actions.setCode('def longest_run(s):\n    return 0\n');
  h.actions.done();
  await h.settle();
  await h.clock.advance(100_000);
  h.actions.end();
  await h.settle();
  return h;
}

describe('report flow: ending the interview', () => {
  it('stops the microphone and the clock, and shows exactly what would be uploaded', async () => {
    const h = await finished();

    expect(h.view()).toMatchObject({ status: 'finishing', mic: 'off', elapsedSec: 120, liveCaption: '' });
    expect(h.speech.log.at(-1)).toBe('stop');
    expect(h.speech.listeners).toBe(0);
    expect(h.view().report).toMatchObject({ state: 'confirm', report: null, error: null });
    expect(h.view().report.payload).toEqual({
      problem: { title: 'Longest Run Without Repeats', statement: h.deps.problem.statement },
      durationSec: 120,
      style: { format: 'google', strictness: 'strict', allowRun: true },
      transcript: [
        { t: 0, who: 'interviewer', text: 'Here is the problem.' },
        { t: 20, who: 'you', text: 'Can the string be empty?' },
        { t: 120, who: 'interviewer', text: 'Thanks for your time. Your report is next.' },
      ],
      checklist: [
        { item: 'clarify', state: { at: 20, by: 'candidate', detail: 'you asked' } },
        { item: 'approach', state: null },
        { item: 'complexity', state: null },
        { item: 'edgeCases', state: null },
        { item: 'verify', state: null },
        { item: 'hiddenTests', state: null },
        { item: 'followUp', state: null },
      ],
      hintsUsed: 0,
      solutions: [{
        version: 1, atSec: 20, code: 'def longest_run(s):\n    return 0\n', passed: 12, total: 12, tooSlow: false, firstFail: null,
      }],
      tips: [],
      selfAssessment: null,
    });

    // Nothing has been uploaded, and time no longer moves.
    expect(h.ai.tasks()).not.toContain('finalReport');
    const ticks = h.policy.count('tick');
    await h.clock.advance(10_000);
    expect(h.view().elapsedSec).toBe(120);
    expect(h.policy.count('tick')).toBe(ticks);

    // The room's actions are over.
    h.actions.say('still there?');
    h.actions.setCode('late edit');
    h.actions.done();
    await h.actions.run();
    await h.settle();
    expect(h.view().lines).toHaveLength(4);
    expect(h.view().code).toBe('def longest_run(s):\n    return 0\n');
    expect(h.runner.runs).toHaveLength(0);
  });

  it('saves the session with the on-device report straight away, so closing the tab loses nothing', async () => {
    const h = await finished();
    expect(h.persisted).toHaveLength(1);
    expect(h.persisted[0]).toMatchObject({
      id: h.view().id, problemId: 'longest-unique-run', problemTitle: 'Longest Run Without Repeats',
      startedAt: STARTED_AT, durationSec: 120,
      report: { source: 'local' },
      moves: [{ t: 0, move: 'opening' }, { t: 120, move: 'ack' }],
    });
    expect(h.persisted[0]?.reportInput).toEqual(h.view().report.payload);
    expect(h.persisted[0]?.lines).toHaveLength(4);
  });

  it('uploads only after the user confirms, then merges the cloud report with local facts', async () => {
    const h = await finished();
    const pending = defer<ReportAi>();
    h.ai.on('finalReport', () => pending.promise);

    h.actions.confirmReport();
    await h.settle();
    expect(h.view().report.state).toBe('generating');
    expect(h.ai.callsOf('finalReport')).toHaveLength(1);
    expect(h.ai.callsOf('finalReport')[0]?.input).toEqual(h.view().report.payload);

    // Confirming twice does not upload twice.
    h.actions.confirmReport();
    pending.resolve(CLOUD_REPORT);
    await h.settle();
    expect(h.ai.callsOf('finalReport')).toHaveLength(1);
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'cloud', what: 'Report' });

    const { state, report } = h.view().report;
    expect(state).toBe('ready');
    expect(h.view().status).toBe('ended');
    expect(report).toMatchObject({
      id: h.view().id, source: 'cloud', problemId: 'longest-unique-run', startedAt: STARTED_AT, durationSec: 120,
      summary: 'A strong session.', nextTime: 'Try a harder problem.',
      nativeWalkthrough: CLOUD_REPORT.nativeWalkthrough,
      hintsUsed: 0, selfAssessment: null, followUps: [], howToSay: [],
    });
    expect(report?.scores).toEqual(CLOUD_REPORT.scores.map((s) => ({ ...s, atSec: Math.min(s.atSec ?? 0, 120) })));
    expect(report?.checklist[0]).toEqual({
      item: 'clarify', label: 'Clarified the problem', state: { at: 20, by: 'candidate', detail: 'you asked' },
    });
    expect(report?.solutions).toHaveLength(1);
    expect(report?.hybrid).toEqual(h.meter.snapshot());
    expect(report?.cloudNote).toContain('the report request you approved (transcript');

    expect(h.persisted).toHaveLength(2);
    expect(h.persisted[1]?.report).toEqual(report);
  });

  it('decline: the short on-device report, nothing uploaded', async () => {
    const h = await finished();
    h.actions.declineReport();
    await h.settle();

    expect(h.view().status).toBe('ended');
    expect(h.view().report).toMatchObject({ state: 'ready', error: null, report: { source: 'local', nativeWalkthrough: '' } });
    expect(h.ai.tasks()).not.toContain('finalReport');
    expect(h.view().report.report?.cloudNote).not.toContain('report request');
    // The report saved when the interview ended, saved once more when the coaching was known
    // (wave 12, S5: here it could not be written, so [] and null).
    expect(h.persisted).toHaveLength(2);
    expect(h.persisted[1]?.report).toEqual(h.view().report.report);
    expect(h.view().report.report).toMatchObject({ turnCoaching: [], coachingSource: null });

    // A change of mind is never an upload by itself: confirming now does nothing, and asking for
    // the full report shows the payload again and waits for an answer.
    h.actions.confirmReport();
    await h.settle();
    expect(h.view().report.state).toBe('ready');
    h.actions.retryReport();
    await h.settle();
    expect(h.view().report.state).toBe('confirm');
    expect(h.ai.tasks()).not.toContain('finalReport');
    h.actions.declineReport();
    await h.settle();
    expect(h.view().report).toMatchObject({ state: 'ready', report: { source: 'local' } });
  });

  it('offline: a deferred local report; back online, retry asks for consent before anything is sent', async () => {
    const h = await finished({ online: false });

    expect(h.view().status).toBe('ended');
    expect(h.view().report).toMatchObject({ state: 'deferred', report: { source: 'local' } });
    expect(h.view().report.payload).not.toBeNull();
    // Saved at the end, and again when the (on-device) coaching was known (wave 12, S5).
    expect(h.persisted).toHaveLength(2);
    expect(h.persisted[0]?.reportInput).toEqual(h.view().report.payload);

    // Still offline: nothing changes.
    h.actions.retryReport();
    h.actions.confirmReport();
    await h.settle();
    expect(h.view().report.state).toBe('deferred');

    h.world.online = true;
    h.actions.retryReport();
    await h.settle();
    expect(h.view().report.state).toBe('confirm');
    expect(h.ai.tasks()).not.toContain('finalReport');

    h.actions.confirmReport();
    await h.settle();
    expect(h.view().report).toMatchObject({ state: 'ready', report: { source: 'cloud' } });
    expect(h.persisted).toHaveLength(3);
    expect(h.persisted[2]?.report?.source).toBe('cloud');
  });

  it('error: says what failed, retry sends the approved payload again, and works', async () => {
    const h = await finished();
    let attempts = 0;
    h.ai.on('finalReport', () => {
      attempts += 1;
      if (attempts === 1) throw new AiUnavailableError('finalReport', 'all models failed');
      return CLOUD_REPORT;
    });

    h.actions.confirmReport();
    await h.settle();
    expect(h.view().report).toMatchObject({
      state: 'error', error: 'The cloud model is not available right now. Try again in a minute.', report: null, note: null,
    });
    expect(h.view().status).toBe('finishing');

    h.actions.retryReport();
    await h.settle();
    expect(attempts).toBe(2);
    expect(h.view().report).toMatchObject({ state: 'ready', error: null, report: { source: 'cloud' } });
  });

  it('error then decline: the local report does not hide that a request was made', async () => {
    const h = await finished();
    h.ai.on('finalReport', () => { throw new Error('500'); });
    h.actions.confirmReport();
    await h.settle();
    // In plain words, not as a status code.
    expect(h.view().report.error).toBe('The cloud model is busy right now and did not write the report. Try again in a minute.');
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'cloud', what: 'Report (no answer)' });

    h.actions.declineReport();
    await h.settle();
    const report = h.view().report.report;
    expect(h.view().report.state).toBe('ready');
    expect(report?.source).toBe('local');
    // Nobody can tell whether it arrived: the note says exactly that.
    expect(report?.cloudNote).toContain('a report request you approved, which got no answer and may not have arrived');
    expect(h.persisted.at(-1)?.report).toEqual(report);
  });

  it('going offline between consent and upload defers instead of failing', async () => {
    const h = await finished();
    h.world.online = false;
    h.actions.confirmReport();
    await h.settle();
    expect(h.view().report).toMatchObject({ state: 'deferred', report: { source: 'local' } });
    expect(h.ai.tasks()).not.toContain('finalReport');
  });

  it('a report that cannot be read is an error with a way out, not a crash', async () => {
    const h = await finished();
    h.ai.on('finalReport', () => null as unknown as ReportAi);
    h.actions.confirmReport();
    await h.settle();
    expect(h.view().report).toMatchObject({
      state: 'error', error: 'The report came back in a form that could not be read. Try again in a minute.',
    });
    h.actions.declineReport();
    await h.settle();
    expect(h.view().report).toMatchObject({ state: 'ready', report: { source: 'local' } });
  });

  it('gives up on a report that never comes back', async () => {
    const h = await finished();
    h.ai.on('finalReport', () => new Promise<ReportAi>(() => {}));
    h.actions.confirmReport();
    await h.clock.advance(45_000 * 3 + 5000);
    expect(h.view().report).toMatchObject({
      state: 'error', error: 'The cloud model took too long to write the report. Try again in a minute.', note: null,
    });
  });

  it('a save that fails does not break the report', async () => {
    const h = setup();
    h.deps.persist = () => Promise.reject(new Error('disk full'));
    h.policy.on('endPressed', { effects: ['finish'] });
    await h.start();
    h.actions.end();
    await h.settle();
    h.actions.declineReport();
    await h.settle();
    expect(h.view().report.state).toBe('ready');
  });

  it('keeps the words the candidate was still saying when the interview ended, without reacting to them', async () => {
    const h = setup();
    h.policy.on('endPressed', { effects: ['finish'] });
    await h.start();
    h.speech.unfinished = 'and that is why it is O of n';
    const calls = h.ai.calls.length;

    h.actions.end();
    await h.settle();

    expect(h.view().lines.at(-1)).toMatchObject({ who: 'you', text: 'and that is why it is O of n', t: 0 });
    expect(h.view().report.payload?.transcript.at(-1)?.text).toBe('and that is why it is O of n');
    expect(h.policy.count('utterance')).toBe(0);
    expect(h.ai.calls).toHaveLength(calls);
  });

  it('End during the wrap-up goes straight to the report, even while a reply is still being generated', async () => {
    const h = setup();
    await h.start();
    h.policy.state = { ...h.policy.state, phase: 'wrapUp', pending: 'questions' };
    h.policy.on('utterance', { move: 'answer', effects: ['answerQuestion'] });
    h.ai.on('answerClarification', () => new Promise(() => {}));
    await h.hear('What is it like to work there?');
    expect(h.view().mic).toBe('thinking');

    h.actions.end();
    expect(h.view().status).toBe('finishing');
    expect(h.view().report.state).toBe('confirm');
    expect(h.view().mic).toBe('off');
    // The reply that was being generated is dropped, not spoken into the report screen.
    await h.clock.advance(60_000);
    expect(h.speaker.spoken).toEqual([]);
    expect(h.interviewerLines()).toEqual([]);
  });

  it('End pressed twice skips straight to the report, whatever the interviewer is doing', async () => {
    const h = setup({ headphones: false });
    h.speaker.auto = false;
    h.policy.on('endPressed', { move: 'selfAssess', say: "Okay, let's stop here. How do you think it went?" });
    await h.start();
    h.actions.toggleMic();

    h.actions.end();
    await h.settle();
    expect(h.view().status).toBe('live');
    expect(h.speaker.playing).toBe(true);

    h.actions.end();
    expect(h.view().status).toBe('finishing');
    expect(h.view().report.state).toBe('confirm');
    expect(h.speaker.playing).toBe(false);
    // The shared microphone is handed back clean for the next session.
    expect(h.speech.held).toEqual([]);
    await h.settle();
    expect(h.policy.count('endPressed')).toBe(1);
  });
});
