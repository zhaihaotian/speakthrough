// What happens when the interview ends: stop listening, build the report request, save the
// session at once, and have cloud Gemini write the report. A failure shows an error with Retry,
// which sends the same request again.
// Wave 12, S5: the per-turn English coaching (`coachTurns`) is written in parallel with finalReport.
// The report waits for it up to COACHING_WAIT_MS; a later answer is dropped.

import { AiAbortedError, AiUnavailableError } from '@/contracts';
import type { Report, SessionView } from '@/contracts';
import { COACHING_WAIT_MS, NO_COACHING, coachedTurns, coachingInput } from './coaching';
import type { Coaching } from './coaching';
import type { SessionCore } from './core';
import { buildRecord } from './record';
import { buildReportInput, mergeCloudReport } from './reportBuilder';
import type { ReportFacts } from './reportBuilder';
import { attemptNote, readAttempt, reportErrorText, waitingNote } from './reportProgress';

/** How often the "still waiting" note is looked at while the cloud writes the report. */
const PROGRESS_EVERY_MS = 1000;
/** Tries of the report model the cap allows for (the AI layer retries the same model). */
const REPORT_TRIES = 3;
const UPLOADED = 'the transcript, code versions, checklist and phrasing tips';
const COACHED = 'the text of your turns, for the per-turn English coaching';

export interface ReportFlow {
  /** Ends the interview (effect 'finish', or End pressed twice) and starts the report. */
  finish(): void;
  /** After a failed report: the same request again. */
  retry(): void;
}

export function createReportFlow(core: SessionCore, hooks: { stopLive(): void }): ReportFlow {
  const { deps, memory, problem, store, timers } = core;
  let lastSaved = '';
  let stopProgress: (() => void) | null = null;
  /** The coaching once it is known (null while it is being written or not asked for yet). */
  let coaching: Coaching | null = null;
  /** The one coaching request of this interview, once started. */
  let coachingRun: Promise<void> | null = null;
  let coachingUpload: 'none' | 'sent' | 'unanswered' = 'none';

  function facts(): ReportFacts {
    const view = store.get();
    const followUps: string[] = [];
    // The model asks follow-ups in its own words; the policy keeps which ones.
    for (const index of core.policy.view().followUpsAsked) {
      const ask = problem.hidden.followUps[index]?.ask;
      if (ask !== undefined) followUps.push(ask);
    }
    return {
      id: view.id,
      problem,
      startedAt: memory.startedAt,
      durationSec: core.nowSec(),
      style: view.style,
      lines: view.lines,
      privateLineIds: memory.privateLineIds,
      checklist: memory.checklist,
      versions: memory.versions,
      followUps,
      tips: memory.tips,
      meter: deps.meter.snapshot(),
      selfAssessment: memory.selfAssessment,
      cloud: {
        reviewedVersions: memory.reviewedVersions,
        unansweredReviews: memory.unansweredReviews,
        report: memory.reportUpload,
        cloudVoiceLines: memory.cloudVoiceLines,
        coaching: coachingUpload,
      },
      coaching,
    };
  }

  /**
   * Starts the coaching once (S5). Resolves when it is known, at most COACHING_WAIT_MS after it
   * started (a later answer is dropped: no coaching, null source).
   */
  function startCoaching(): Promise<void> {
    if (coachingRun) return coachingRun;
    const input = coachingInput({ problemTitle: problem.title, lines: store.get().lines, privateLineIds: memory.privateLineIds });
    if (input.turns.length === 0) {
      coaching = NO_COACHING;
      coachingRun = Promise.resolve();
      return coachingRun;
    }
    coachingRun = core.call('coachTurns', input, { capMs: COACHING_WAIT_MS })
      .then((result) => {
        if (!core.alive()) return;
        if (result.ok) {
          const source = result.value.source === 'cloud' ? 'cloud' : 'on_device';
          coaching = { items: coachedTurns(result.value.value?.items, input, store.get().lines), source };
          if (source === 'cloud') {
            coachingUpload = 'sent';
            core.privacy('cloud', 'Report coaching', COACHED);
          }
          return;
        }
        coaching = NO_COACHING;
        if (result.reason === 'disposed') return;
        coachingUpload = 'unanswered';
        core.privacy('cloud', 'Report coaching (no answer)', COACHED);
        const err = result.reason === 'error' ? result.error : null;
        if (err !== null && !(err instanceof AiUnavailableError) && !(err instanceof AiAbortedError)) {
          console.warn('[session] the coaching could not be written', err);
        }
      });
    return coachingRun;
  }

  function setReport(patch: Partial<SessionView['report']>, status?: SessionView['status']): void {
    store.update((view) => ({
      ...view,
      status: status ?? view.status,
      report: { ...view.report, ...patch },
    }));
  }

  /** Saves the session with this report (null: not written yet), unless exactly this was saved already. */
  function save(report: Report | null): void {
    const json = JSON.stringify(report);
    if (json === lastSaved) return;
    lastSaved = json;
    const record = buildRecord({ facts: facts(), moves: memory.moves, reportInput: store.get().report.payload, report });
    Promise.resolve()
      .then(() => deps.persist(record))
      .catch((err: unknown) => { console.error('[session] could not save the session', err); });
  }

  function finish(): void {
    if (!core.alive() || store.get().status !== 'live') return;
    memory.endSec = core.nowSec();
    hooks.stopLive();
    store.update((view) => ({
      ...view,
      status: 'finishing',
      elapsedSec: memory.endSec ?? view.elapsedSec,
      mic: 'off',
      liveCaption: '',
      running: false,
      judging: false,
    }));
    setReport({ payload: buildReportInput(facts()) });
    // Saved at once, so closing the tab while the report is written loses nothing.
    save(null);
    void generate();
  }

  function endProgress(): void {
    stopProgress?.();
    stopProgress = null;
  }

  async function generate(): Promise<void> {
    const { payload, state } = store.get().report;
    if (state === 'generating' || payload === null || !core.alive()) return;
    setReport({ state: 'generating', error: null, note: null });

    // While the AI layer retries a busy cloud, the screen says so. What it reports wins; when it
    // reports nothing, the clock is all there is to go on.
    const startedAt = timers.now();
    let attempts = 0;
    let reported = false;
    stopProgress = timers.every(PROGRESS_EVERY_MS, () => {
      if (reported) return;
      const note = waitingNote(timers.now() - startedAt);
      if (note !== null) setReport({ note });
    });
    const onAttempt = (...info: unknown[]) => {
      const attempt = readAttempt(info);
      if (attempt === null) return;
      attempts = Math.max(attempts, attempt.attempt);
      const note = attemptNote(attempt);
      if (note === null) return;
      reported = true;
      setReport({ note });
    };

    // Longer than the AI layer's own tries of the one model, so that this is only the last resort
    // against a call that never settles.
    const capMs = deps.routing().strongTimeoutMs * REPORT_TRIES + 5000;
    // The coaching is written in parallel with the report.
    const coached = startCoaching();
    const result = await core.call('finalReport', payload, { capMs, onAttempt });
    if (!core.alive()) return;
    // The report waits for the coaching (bounded by COACHING_WAIT_MS from its start).
    if (result.ok) await coached;
    if (!core.alive()) return;
    endProgress();

    // The log says what is known: an answer proves the request was sent; without one it may or
    // may not have arrived (and an earlier answered request stays "sent").
    if (!result.ok) {
      if (result.reason === 'disposed') return;
      if (memory.reportUpload === 'none') memory.reportUpload = 'unanswered';
      core.privacy('cloud', 'Report (no answer)', UPLOADED);
      // The technical reason goes to the console; never the payload.
      console.warn('[session] the report could not be generated:', result.reason === 'error' ? result.error : 'no answer in time');
      setReport({
        state: 'error', note: null,
        error: reportErrorText({ online: deps.online(), reason: result.reason, error: result.error, attempts }),
      });
      return;
    }
    if (result.value.source === 'cloud') {
      memory.reportUpload = 'sent';
      core.privacy('cloud', 'Report', UPLOADED);
    }
    let report: Report;
    try {
      report = mergeCloudReport(result.value.value, facts());
    } catch (err) {
      console.error('[session] the cloud report could not be read', err);
      setReport({ state: 'error', note: null, error: 'The report came back in a form that could not be read. Try again in a minute.' });
      return;
    }
    setReport({ state: 'ready', report, error: null, note: null }, 'ended');
    save(report);
  }

  return {
    finish,
    retry() {
      if (core.alive() && store.get().report.state === 'error') void generate();
    },
  };
}
