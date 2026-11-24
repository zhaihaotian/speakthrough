// What happens when the interview ends: stop listening, build the exact upload payload, and let
// the user decide. Nothing is uploaded before confirm(); offline or declined, the report is the
// short one made on this device.

import type { Report, SessionView } from '@/contracts';
import type { SessionCore } from './core';
import { buildRecord } from './record';
import { buildLocalReport, buildReportInput, mergeCloudReport } from './reportBuilder';
import type { ReportFacts } from './reportBuilder';
import { attemptNote, readAttempt, reportErrorText, waitingNote } from './reportProgress';

/** How often the "still waiting" note is looked at while the cloud writes the report. */
const PROGRESS_EVERY_MS = 1000;
const UPLOADED = 'the transcript, code versions, checklist and phrasing tips you approved';

export interface ReportFlow {
  /** Ends the interview (effect 'finish', or End pressed twice). */
  finish(): void;
  /** The user allowed the upload shown in report.payload. */
  confirm(): void;
  /** The user keeps everything on this device. Also the way out of a long wait for the cloud. */
  decline(): void;
  retry(): void;
}

export function createReportFlow(core: SessionCore, hooks: { stopLive(): void }): ReportFlow {
  const { deps, memory, problem, store, timers } = core;
  let lastSaved = '';
  /** The request the screen is waiting for; a newer number means this one was given up on. */
  let current = 0;
  let withdraw: AbortController | null = null;
  let stopProgress: (() => void) | null = null;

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
      ...(deps.interviewMode !== undefined ? { interviewMode: deps.interviewMode } : {}),
    });
    Promise.resolve()
      .then(() => deps.persist(record))
      .catch((err: unknown) => { console.error('[session] could not save the session', err); });
  }

  function showLocal(state: 'ready' | 'deferred'): void {
    const local = buildLocalReport(facts());
    setReport({ state, report: local, error: null, note: null }, 'ended');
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
    if (deps.online()) setReport({ state: 'confirm', report: null, error: null, note: null });
    else showLocal('deferred');
  }

  function endProgress(): void {
    stopProgress?.();
    stopProgress = null;
    withdraw = null;
  }

  async function generate(): Promise<void> {
    const { payload, state } = store.get().report;
    if (state === 'generating' || payload === null || !core.alive()) return;
    if (!deps.online()) {
      showLocal('deferred');
      return;
    }
    current += 1;
    const mine = current;
    const cancel = new AbortController();
    withdraw = cancel;
    setReport({ state: 'generating', error: null, note: null });

    // While the AI layer retries a busy cloud, the screen says so. What it reports wins; when it
    // reports nothing, the clock is all there is to go on.
    const startedAt = timers.now();
    let attempts = 0;
    let reported = false;
    stopProgress = timers.every(PROGRESS_EVERY_MS, () => {
      if (mine !== current || reported) return;
      const note = waitingNote(timers.now() - startedAt);
      if (note !== null) setReport({ note });
    });
    const onAttempt = (...info: unknown[]) => {
      const attempt = readAttempt(info);
      if (mine !== current || attempt === null) return;
      attempts = Math.max(attempts, attempt.attempt);
      const note = attemptNote(attempt);
      if (note === null) return;
      reported = true;
      setReport({ note });
    };

    const routing = deps.routing();
    // Longer than the AI layer's own worst case (several rounds over the chain), so that this is
    // only the last resort against a call that never settles.
    const capMs = routing.strongTimeoutMs * Math.max(1, routing.strongModelChain.length) + 5000;
    const result = await core.call('finalReport', payload, { capMs, signal: cancel.signal, onAttempt });
    if (!core.alive()) return;
    // An answer from the cloud proves the payload left this device, whoever is still waiting for it.
    const uploaded = result.ok && result.value.source === 'cloud';
    if (mine !== current) {
      // The user stopped waiting (decline) and has the on-device report. If the cloud answered
      // after all, the log and the report's note are corrected; the answer itself is not used.
      if (uploaded && memory.reportUpload !== 'sent') {
        memory.reportUpload = 'sent';
        core.privacy('cloud', 'Report', UPLOADED);
        refreshLocal();
      }
      return;
    }
    endProgress();

    // The log says what is known: an answer proves the payload left this device; without one it
    // may or may not have (and an earlier answered request stays "sent").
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
    if (uploaded) {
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

  /** Rebuilds the on-device report that is on screen, after a fact it states has changed. */
  function refreshLocal(): void {
    const { state, report } = store.get().report;
    if ((state !== 'ready' && state !== 'deferred') || report?.source !== 'local') return;
    const local = buildLocalReport(facts());
    setReport({ report: local });
    save(local);
  }

  /** Stops waiting for the cloud. The request was made: whether it arrived is not known. */
  function giveUpWaiting(): void {
    current += 1;
    withdraw?.abort();
    endProgress();
    if (memory.reportUpload === 'none') memory.reportUpload = 'unanswered';
    core.privacy('cloud', 'Report (no answer)', UPLOADED);
  }

  return {
    finish,
    confirm() {
      if (store.get().report.state === 'confirm') void generate();
    },
    decline() {
      if (!core.alive()) return;
      const { state } = store.get().report;
      if (state === 'generating') giveUpWaiting();
      if (state === 'confirm' || state === 'error' || state === 'generating') showLocal('ready');
    },
    retry() {
      if (!core.alive()) return;
      const { state, report } = store.get().report;
      // After an error this exact payload was already approved, so it can be sent again.
      if (state === 'error') void generate();
      // Offline the user was never asked, and after "keep it on this device" the answer was no:
      // either way, show the payload and wait for their answer before anything is sent.
      else if ((state === 'deferred' || (state === 'ready' && report?.source === 'local')) && deps.online()) {
        setReport({ state: 'confirm', error: null, note: null });
      }
    },
  };
}
