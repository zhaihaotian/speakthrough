// What happens when the interview ends: stop listening, build the exact upload payload, and let
// the user decide. Nothing is uploaded before confirm(); offline or declined, the report is the
// short one made on this device.

import { AiUnavailableError } from '@/contracts';
import type { AiResult, Report, ReportAi, SessionView } from '@/contracts';
import type { SessionCore } from './core';
import { buildRecord } from './record';
import { buildLocalReport, buildReportInput, mergeCloudReport } from './reportBuilder';
import type { ReportFacts } from './reportBuilder';
import type { TimedResult } from './timers';
import { messageOf } from './types';

export interface ReportFlow {
  /** Ends the interview (effect 'finish', or End pressed twice). */
  finish(): void;
  /** The user allowed the upload shown in report.payload. */
  confirm(): void;
  /** The user keeps everything on this device. */
  decline(): void;
  retry(): void;
}

export function createReportFlow(core: SessionCore, hooks: { stopLive(): void }): ReportFlow {
  const { deps, memory, problem, store } = core;
  let generating = false;
  let lastSaved = '';

  function facts(): ReportFacts {
    const view = store.get();
    const followUps: string[] = [];
    for (const index of memory.followUpsAsked) {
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
        speech: memory.speech,
        cloudVoiceLines: memory.cloudVoiceLines,
      },
    };
  }

  function setReport(patch: Partial<SessionView['report']>, status?: SessionView['status']): void {
    store.update((view) => ({
      ...view,
      status: status ?? view.status,
      report: { ...view.report, ...patch },
    }));
  }

  /** Saves the session with this report, unless exactly this report was saved already. */
  function save(report: Report): void {
    const json = JSON.stringify(report);
    if (json === lastSaved) return;
    lastSaved = json;
    const record = buildRecord({
      facts: facts(), moves: memory.moves, reportInput: store.get().report.payload, report,
    });
    Promise.resolve()
      .then(() => deps.persist(record))
      .catch((err: unknown) => { console.error('[session] could not save the session', err); });
  }

  function showLocal(state: 'ready' | 'deferred'): void {
    const local = buildLocalReport(facts());
    setReport({ state, report: local, error: null }, 'ended');
    save(local);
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

    const payload = buildReportInput(facts());
    setReport({ payload });
    // The session is saved with the on-device report right away, so closing the tab at the
    // consent dialog loses nothing; the full report replaces it if the user asks for one.
    save(buildLocalReport(facts()));
    if (deps.online()) setReport({ state: 'confirm', report: null, error: null });
    else showLocal('deferred');
  }

  function errorText(result: Exclude<TimedResult<AiResult<ReportAi>>, { ok: true }>): string {
    if (!deps.online()) return 'You went offline before the report came back.';
    if (result.reason === 'timeout') return 'The cloud model took too long to write the report.';
    if (result.error instanceof AiUnavailableError) return 'The cloud model is not available right now.';
    return `The report could not be generated (${messageOf(result.error)}).`;
  }

  async function generate(): Promise<void> {
    const payload = store.get().report.payload;
    if (generating || payload === null || !core.alive()) return;
    if (!deps.online()) {
      showLocal('deferred');
      return;
    }
    generating = true;
    setReport({ state: 'generating', error: null });
    const routing = deps.routing();
    const capMs = routing.strongTimeoutMs * Math.max(1, routing.strongModelChain.length) + 5000;
    const data = 'the transcript, code versions, checklist and phrasing tips you approved';
    const result = await core.call('finalReport', payload, { capMs });
    generating = false;
    if (!core.alive()) return;
    // The log says what is known: an answer proves the payload left this device; without one it
    // may or may not have (and an earlier answered request stays "sent").
    if (!result.ok) {
      if (memory.reportUpload === 'none') memory.reportUpload = 'unanswered';
      core.privacy('cloud', 'Report (no answer)', data);
      setReport({ state: 'error', error: errorText(result) });
      return;
    }
    memory.reportUpload = 'sent';
    core.privacy('cloud', 'Report', data);
    let report: Report;
    try {
      report = mergeCloudReport(result.value.value, facts());
    } catch (err) {
      console.error('[session] the cloud report could not be read', err);
      setReport({ state: 'error', error: 'The report came back in a form that could not be read.' });
      return;
    }
    setReport({ state: 'ready', report, error: null }, 'ended');
    save(report);
  }

  return {
    finish,
    confirm() {
      if (store.get().report.state === 'confirm') void generate();
    },
    decline() {
      const { state } = store.get().report;
      if (state === 'confirm' || state === 'error') showLocal('ready');
    },
    retry() {
      const { state } = store.get().report;
      // After an error this exact payload was already approved, so it can be sent again.
      if (state === 'error') void generate();
      // Offline the user was never asked: show the payload and wait for their answer first.
      else if (state === 'deferred' && deps.online()) setReport({ state: 'confirm', error: null });
    },
  };
}
