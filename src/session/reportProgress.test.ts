import { describe, expect, it } from 'vitest';
import { AiUnavailableError } from '@/contracts';
import type { ReportAi, RunOpts } from '@/contracts';
import { attemptNote, readAttempt, reportErrorText, waitingNote } from './reportProgress';
import { CLOUD_REPORT, defer } from './testkit/fakes';
import { setup } from './testkit/harness';

type Progress = (...info: unknown[]) => void;

/** The progress callback the session hands to the AI layer next to the contract's RunOpts. */
function progressOf(opts: RunOpts | undefined): Progress {
  const given = (opts as { onAttempt?: Progress } | undefined)?.onAttempt;
  if (!given) throw new Error('the session passed no progress callback');
  return given;
}

/** A session that has ended and is waiting for the user's answer about the upload. */
async function atConsent(options: Parameters<typeof setup>[0] = {}) {
  const h = setup(options);
  h.policy.on('endPressed', { effects: ['finish'] });
  await h.start();
  await h.clock.advance(30_000);
  h.actions.end();
  await h.settle();
  return h;
}

describe('report progress: words', () => {
  it('reads what the AI layer reports about a try, in the shapes it might use', () => {
    expect(readAttempt([{ attempt: 2, of: 3, reason: 'HTTP 500 high demand' }])).toEqual({ attempt: 2, of: 3, reason: 'HTTP 500 high demand' });
    expect(readAttempt([{ attempt: 4, total: 9, error: new Error('429') }])).toEqual({ attempt: 4, of: 9, reason: '429' });
    expect(readAttempt([{ round: 2, rounds: 3, status: 503 }])).toEqual({ attempt: 2, of: 3, reason: '503' });
    expect(readAttempt([3, 5])).toEqual({ attempt: 3, of: 5, reason: '' });
    expect(readAttempt([2])).toEqual({ attempt: 2, of: null, reason: '' });
    // The shape the AI layer actually reports (src/ai/cloudChain.ts, AttemptInfo), with its reasons.
    const told = (attempt: number, reason: string) => readAttempt([{ task: 'finalReport', attempt, model: 'gemini-3.8-flash', reason }]);
    expect(told(1, '')).toEqual({ attempt: 1, of: null, reason: '' });
    expect(attemptNote(told(2, '500 high demand') ?? { attempt: 0, of: null, reason: '' }))
      .toBe('The cloud model is busy. Trying again (try 2)…');
    expect(attemptNote(told(3, '429 daily limit exceeded') ?? { attempt: 0, of: null, reason: '' }))
      .toBe('A cloud model has reached its usage limit. Trying another way (try 3)…');
    expect(attemptNote(told(4, '429 rate limited') ?? { attempt: 0, of: null, reason: '' }))
      .toBe('A cloud model has reached its usage limit. Trying another way (try 4)…');
    expect(attemptNote(told(5, 'timeout no answer in time') ?? { attempt: 0, of: null, reason: '' }))
      .toBe('The cloud model did not answer. Trying again (try 5)…');
    for (const junk of [[], [null], ['2'], [{}], [{ attempt: 0 }], [{ attempt: Number.NaN }], [-1]]) {
      expect(readAttempt(junk)).toBeNull();
    }
  });

  it('says nothing for the first try, and says why it is trying again after that', () => {
    expect(attemptNote({ attempt: 1, of: 3, reason: '' })).toBeNull();
    expect(attemptNote({ attempt: 2, of: 3, reason: 'This model is currently experiencing high demand' }))
      .toBe('The cloud model is busy. Trying again (2 of 3)…');
    expect(attemptNote({ attempt: 3, of: null, reason: 'requests per day limit exceeded on Free Tier' }))
      .toBe('A cloud model has reached its usage limit. Trying another way (try 3)…');
    // No reason given: only what is certain.
    expect(attemptNote({ attempt: 2, of: 3, reason: '' })).toBe('The cloud model did not answer. Trying again (2 of 3)…');
    // A total smaller than the try number is not shown.
    expect(attemptNote({ attempt: 4, of: 3, reason: '' })).toBe('The cloud model did not answer. Trying again (try 4)…');
  });

  it('with no news from the AI layer, only the clock speaks', () => {
    expect(waitingNote(0)).toBeNull();
    expect(waitingNote(19_999)).toBeNull();
    expect(waitingNote(20_000)).toBe('This is taking a while. The cloud model may be busy; still waiting…');
    expect(waitingNote(50_000)).toBe('Still waiting for the cloud model. It may be busy; this can take up to two minutes.');
  });

  it('puts every failure in plain words: no status codes, no stack of model names', () => {
    const say = (error: unknown, attempts = 0, online = true) => reportErrorText({ online, reason: 'error', error, attempts });
    expect(say(new AiUnavailableError('finalReport', 'finalReport is unavailable: This model is currently experiencing high demand'), 6))
      .toBe('The cloud model is busy right now and did not write the report after 6 tries. Try again in a minute.');
    expect(say(new AiUnavailableError('finalReport', 'finalReport is unavailable: Generate content requests per day limit exceeded on Free Tier, limit: 20')))
      .toBe('The cloud model has reached its usage limit for now, so the report was not written. Try again later.');
    expect(say(new AiUnavailableError('finalReport', 'finalReport is unavailable: no answer within 45000 ms')))
      .toBe('The cloud model took too long to write the report. Try again in a minute.');
    expect(say(new AiUnavailableError('finalReport', 'finalReport is unavailable: this device is offline')))
      .toBe('The cloud could not be reached. Check your connection and try again.');
    expect(say(new AiUnavailableError('finalReport', 'finalReport is unavailable: no cloud model is configured')))
      .toBe('The cloud model is not available right now. Try again in a minute.');
    expect(say(new TypeError("Cannot read properties of undefined (reading 'x')")))
      .toBe('The cloud model could not write the report. Try again in a minute.');
    expect(say(undefined)).toBe('The cloud model could not write the report. Try again in a minute.');
    expect(say(new Error('503'), 0, false)).toBe('You went offline before the report came back. Try again when you are back online.');
    expect(reportErrorText({ online: true, reason: 'timeout', attempts: 3 }))
      .toBe('The cloud model took too long to write the report. Try again in a minute.');
    for (const text of [say(new Error('HTTP 500')), say(new Error('429 quota'))]) expect(text).not.toMatch(/\d{3}/);
  });
});

describe('report progress: a busy cloud', () => {
  it('shows what the AI layer reports while it retries, and clears it when the report arrives', async () => {
    const h = await atConsent();
    const pending = defer<ReportAi>();
    let progress: Progress = () => {};
    h.ai.on('finalReport', (_input, opts) => {
      progress = progressOf(opts);
      return pending.promise;
    });

    h.actions.confirmReport();
    await h.settle();
    expect(h.view().report).toMatchObject({ state: 'generating', note: null });

    progress({ attempt: 1, of: 6 });
    expect(h.view().report.note).toBeNull();
    progress({ attempt: 2, of: 6, reason: 'HTTP 500 This model is currently experiencing high demand' });
    expect(h.view().report.note).toBe('The cloud model is busy. Trying again (2 of 6)…');
    // What the AI layer says wins over the clock from then on.
    await h.clock.advance(60_000);
    expect(h.view().report.note).toBe('The cloud model is busy. Trying again (2 of 6)…');
    progress({ attempt: 3, of: 6, reason: 'HTTP 429 per day limit exceeded' });
    expect(h.view().report.note).toBe('A cloud model has reached its usage limit. Trying another way (3 of 6)…');

    pending.resolve(CLOUD_REPORT);
    await h.settle();
    expect(h.view().report).toMatchObject({ state: 'ready', note: null, error: null, report: { source: 'cloud' } });
    // Late news about a finished request changes nothing.
    progress({ attempt: 4, of: 6 });
    expect(h.view().report.note).toBeNull();
    expect(h.clock.pending).toBe(0);
  });

  it('with a client that reports nothing, says after a while that it is still waiting', async () => {
    const h = await atConsent();
    const pending = defer<ReportAi>();
    h.ai.on('finalReport', () => pending.promise);
    h.actions.confirmReport();
    await h.clock.advance(19_000);
    expect(h.view().report).toMatchObject({ state: 'generating', note: null });
    await h.clock.advance(1000);
    expect(h.view().report.note).toBe('This is taking a while. The cloud model may be busy; still waiting…');
    await h.clock.advance(30_000);
    expect(h.view().report.note).toBe('Still waiting for the cloud model. It may be busy; this can take up to two minutes.');
    pending.resolve(CLOUD_REPORT);
    await h.settle();
    expect(h.view().report).toMatchObject({ state: 'ready', note: null });
  });

  it('when every try fails: says so in plain words with the number of tries, and Retry works', async () => {
    const h = await atConsent();
    let calls = 0;
    h.ai.on('finalReport', (_input, opts) => {
      calls += 1;
      if (calls > 1) return CLOUD_REPORT;
      const progress = progressOf(opts);
      for (let attempt = 1; attempt <= 6; attempt += 1) progress({ attempt, of: 6, reason: 'HTTP 500 high demand' });
      throw new AiUnavailableError('finalReport', 'finalReport is unavailable: This model is currently experiencing high demand');
    });

    h.actions.confirmReport();
    await h.settle();
    expect(h.view().report).toMatchObject({
      state: 'error', note: null, report: null,
      error: 'The cloud model is busy right now and did not write the report after 6 tries. Try again in a minute.',
    });
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'cloud', what: 'Report (no answer)' });

    h.actions.retryReport();
    await h.settle();
    expect(calls).toBe(2);
    expect(h.view().report).toMatchObject({ state: 'ready', error: null, note: null, report: { source: 'cloud' } });
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'cloud', what: 'Report' });
    expect(h.view().report.report?.cloudNote).toContain('the report request you approved (transcript');
  });

  it('a progress callback that the client calls with nonsense is ignored', async () => {
    const h = await atConsent();
    h.ai.on('finalReport', (_input, opts) => {
      const progress = progressOf(opts);
      progress();
      progress(null);
      progress({ attempt: 'two' });
      return CLOUD_REPORT;
    });
    h.actions.confirmReport();
    await h.settle();
    expect(h.view().report).toMatchObject({ state: 'ready', note: null });
  });
});

describe('report progress: not waiting any longer', () => {
  it('"keep it on this device" during the wait shows the on-device report at once and withdraws the request', async () => {
    const h = await atConsent();
    const pending = defer<ReportAi>();
    h.ai.on('finalReport', () => pending.promise);
    h.actions.confirmReport();
    await h.clock.advance(25_000);
    expect(h.view().report.state).toBe('generating');

    h.actions.declineReport();
    await h.settle();
    expect(h.view().status).toBe('ended');
    expect(h.view().report).toMatchObject({ state: 'ready', note: null, error: null, report: { source: 'local' } });
    expect(h.ai.callsOf('finalReport')[0]?.opts?.signal?.aborted).toBe(true);
    // The request was made: nobody can say whether it arrived, and the log and the report say that.
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'cloud', what: 'Report (no answer)' });
    expect(h.view().report.report?.cloudNote).toContain('a report request you approved, which got no answer and may not have arrived');
    expect(h.persisted.at(-1)?.report).toEqual(h.view().report.report);

    // The withdrawn call failing later changes nothing, and no timer is left running.
    pending.reject(new AiUnavailableError('finalReport', 'finalReport is unavailable: the call was cancelled'));
    await h.clock.advance(200_000);
    expect(h.view().report).toMatchObject({ state: 'ready', error: null, report: { source: 'local' } });
    expect(h.clock.pending).toBe(0);
  });

  it('if the cloud answers after all, the on-device report stays, and its note is corrected', async () => {
    const h = await atConsent();
    const pending = defer<ReportAi>();
    h.ai.on('finalReport', () => pending.promise);
    h.actions.confirmReport();
    await h.settle();
    h.actions.declineReport();
    await h.settle();

    pending.resolve(CLOUD_REPORT);
    await h.settle();
    const report = h.view().report.report;
    expect(h.view().report.state).toBe('ready');
    expect(report?.source).toBe('local');
    expect(report?.cloudNote).toContain('the report request you approved (transcript');
    expect(report?.cloudNote).not.toContain('may not have arrived');
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'cloud', what: 'Report' });
    expect(h.persisted.at(-1)?.report).toEqual(report);
  });

  it('confirming or retrying while a request is under way does not send a second one', async () => {
    const h = await atConsent();
    const pending = defer<ReportAi>();
    h.ai.on('finalReport', () => pending.promise);
    h.actions.confirmReport();
    await h.settle();
    h.actions.confirmReport();
    h.actions.retryReport();
    await h.settle();
    expect(h.ai.callsOf('finalReport')).toHaveLength(1);
    expect(h.view().report.state).toBe('generating');
    pending.resolve(CLOUD_REPORT);
    await h.settle();
    expect(h.view().report.state).toBe('ready');
  });

  it('going offline during the wait is said as that, not as a model failure', async () => {
    const h = await atConsent();
    h.ai.on('finalReport', () => {
      h.world.online = false;
      throw new AiUnavailableError('finalReport', 'finalReport is unavailable: this device is offline');
    });
    h.actions.confirmReport();
    await h.settle();
    expect(h.view().report).toMatchObject({
      state: 'error', error: 'You went offline before the report came back. Try again when you are back online.',
    });
    // Retry while still offline: the on-device report, to be completed later.
    h.actions.retryReport();
    await h.settle();
    expect(h.view().report).toMatchObject({ state: 'deferred', report: { source: 'local' } });
  });
});
