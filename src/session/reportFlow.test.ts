import { describe, expect, it } from 'vitest';
import { AiUnavailableError } from '@/contracts';
import type { ReportAi } from '@/contracts';
import { CLOUD_REPORT, defer } from './testkit/fakes';
import { STARTED_AT, setup } from './testkit/harness';

/** A short session that reaches the end of the interview; `report` answers finalReport. */
async function finished(options: Parameters<typeof setup>[0] = {}, report?: () => ReportAi | Promise<ReportAi>) {
  const h = setup(options);
  if (report) h.ai.on('finalReport', report);
  h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
  h.policy.on('turn', {
    tag: 'question',
    checks: [{ item: 'clarify', state: { at: 20, by: 'candidate', detail: 'you asked' } }],
  });
  h.policy.on('doneButton', { effects: ['judge'], note: 'tests ran' });
  h.policy.on('endPressed', { move: 'wrapUp', say: 'Thanks for your time. Goodbye!', effects: ['finish'] });
  await h.start();
  await h.clock.advance(20_000);
  await h.say('Can the string be empty?', 0);
  h.actions.setCode('def longest_run(s):\n    return 0\n');
  h.actions.done();
  await h.settle();
  await h.clock.advance(100_000);
  h.actions.end();
  await h.settle();
  return h;
}

describe('report flow: ending the interview', () => {
  it('stops the microphone and the clock, and sends exactly the report request', async () => {
    const pending = defer<ReportAi>();
    const h = await finished({}, () => pending.promise);

    expect(h.view()).toMatchObject({ status: 'finishing', mic: 'off', elapsedSec: 120, liveCaption: '' });
    expect(h.speech.log.at(-1)).toBe('stop');
    expect(h.speech.listeners).toBe(0);
    expect(h.view().report).toMatchObject({ state: 'generating', report: null, error: null });
    expect(h.view().report.payload).toEqual({
      problem: { title: 'Longest Run Without Repeats', statement: h.deps.problem.statement },
      durationSec: 120,
      style: { format: 'google', strictness: 'strict', allowRun: true },
      transcript: [
        { t: 0, who: 'interviewer', text: 'Here is the problem.' },
        { t: 20, who: 'you', text: 'Can the string be empty?' },
        { t: 120, who: 'interviewer', text: 'Thanks for your time. Goodbye!' },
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
    expect(h.ai.callsOf('finalReport').map((c) => c.input)).toEqual([h.view().report.payload]);

    // Time no longer moves.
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

  it('saves the session at once, before the report is written, so closing the tab loses nothing', async () => {
    const h = await finished({}, () => new Promise<ReportAi>(() => {}));
    expect(h.persisted).toHaveLength(1);
    expect(h.persisted[0]).toMatchObject({
      id: h.view().id, problemId: 'longest-unique-run', problemTitle: 'Longest Run Without Repeats',
      startedAt: STARTED_AT, durationSec: 120, report: null,
      moves: [{ t: 0, move: 'opening' }, { t: 120, move: 'wrapUp' }],
    });
    expect(h.persisted[0]?.reportInput).toEqual(h.view().report.payload);
    expect(h.persisted[0]?.lines).toHaveLength(4);
  });

  it('merges the cloud report with the facts of this session and saves it', async () => {
    const h = await finished();
    expect(h.ai.callsOf('finalReport')).toHaveLength(1);
    expect(h.view().privacyLog.some((e) => e.where === 'cloud' && e.what === 'Report')).toBe(true);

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
    expect(report?.cloudNote).toContain('the report request (transcript');

    expect(h.persisted).toHaveLength(2);
    expect(h.persisted[1]?.report).toEqual(report);
  });

  it('error: says what failed, Retry sends the same request again, and works', async () => {
    let attempts = 0;
    const h = await finished({}, () => {
      attempts += 1;
      if (attempts === 1) throw new AiUnavailableError('finalReport', 'the model failed');
      return CLOUD_REPORT;
    });
    expect(h.view().report).toMatchObject({
      state: 'error', error: 'The cloud model is not available right now. Try again in a minute.', report: null, note: null,
    });
    expect(h.view().status).toBe('finishing');
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'cloud', what: 'Report (no answer)' });

    h.actions.retryReport();
    await h.settle();
    expect(attempts).toBe(2);
    expect(h.ai.callsOf('finalReport')[1]?.input).toEqual(h.view().report.payload);
    expect(h.view().report).toMatchObject({ state: 'ready', error: null, report: { source: 'cloud' } });
    expect(h.view().report.report?.cloudNote).toContain('the report request (transcript');
  });

  it('offline: the request fails plainly; Retry is the way on', async () => {
    const h = await finished({ online: false }, () => { throw new AiUnavailableError('finalReport', 'offline'); });
    expect(h.view().report).toMatchObject({
      state: 'error', error: 'You went offline before the report came back. Try again when you are back online.',
    });
    h.world.online = true;
    h.ai.on('finalReport', () => CLOUD_REPORT);
    h.actions.retryReport();
    await h.settle();
    expect(h.view().report).toMatchObject({ state: 'ready', report: { source: 'cloud' } });
  });

  it('a report that cannot be read is an error with Retry, not a crash', async () => {
    const h = await finished({}, () => null as unknown as ReportAi);
    expect(h.view().report).toMatchObject({
      state: 'error', error: 'The report came back in a form that could not be read. Try again in a minute.',
    });
    // Retry only after an error: a second Retry while one runs sends nothing more.
    const pending = defer<ReportAi>();
    h.ai.on('finalReport', () => pending.promise);
    h.actions.retryReport();
    h.actions.retryReport();
    await h.settle();
    expect(h.ai.callsOf('finalReport')).toHaveLength(2);
  });

  it('gives up on a report that never comes back', async () => {
    const h = await finished({}, () => new Promise<ReportAi>(() => {}));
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
    expect(h.view().report.state).toBe('ready');
  });

  it('End during the wrap-up goes straight to the report, even while a reply is still being generated', async () => {
    const h = setup();
    await h.start();
    h.policy.state = { ...h.policy.state, phase: 'wrapUp' };
    h.policy.on('turn', { move: 'react', say: 'A reply that comes too late.' });
    h.ai.on('interviewerAct', () => new Promise(() => {}));
    await h.say('What is it like to work there?', 1000);
    expect(h.view().mic).toBe('thinking');

    h.actions.end();
    expect(h.view().status).toBe('finishing');
    expect(h.view().report.state).toBe('generating');
    expect(h.view().mic).toBe('off');
    // The reply that was being generated is dropped, not spoken into the report screen.
    await h.clock.advance(60_000);
    expect(h.speaker.spoken).toEqual([]);
    expect(h.interviewerLines()).toEqual([]);
  });

  it('End pressed twice skips straight to the report, whatever the interviewer is doing', async () => {
    const h = setup();
    h.speaker.auto = false;
    h.policy.on('endPressed', { move: 'selfAssess', say: "Okay, let's stop here. How do you think it went?" });
    await h.start();

    h.actions.end();
    await h.settle();
    expect(h.view().status).toBe('live');
    expect(h.speaker.playing).toBe(true);

    h.actions.end();
    expect(h.view().status).toBe('finishing');
    expect(h.view().report.state).toBe('generating');
    expect(h.speaker.playing).toBe(false);
    // The microphone is closed and handed back unpaused for the next session.
    expect(h.speech.state).toBe('off');
    expect(h.speech.paused).toBe(0);
    await h.settle();
    expect(h.policy.count('endPressed')).toBe(1);
  });
});
