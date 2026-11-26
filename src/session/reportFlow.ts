// What happens when the interview ends: stop listening, build the exact upload payload, and let
// the user decide. Nothing is uploaded before confirm(); offline or declined, the report is the
// short one made on this device.
// Wave 12, S5: the per-turn English coaching (`coachTurns`) is written when the report is: with the
// upload approved, in the cloud ({ consented: true }) in parallel with finalReport; declined or
// offline, on this device. The report waits for it up to COACHING_WAIT_MS; a later answer is
// dropped. The on-device report shows at once and gains the coaching when it is known.

import { AiAbortedError, AiMissError, AiUnavailableError } from '@/contracts';
import type { Report, SessionView } from '@/contracts';
import { COACHING_WAIT_MS, NO_COACHING, coachedTurns, coachingInput } from './coaching';
import type { Coaching } from './coaching';
import type { SessionCore } from './core';
import { buildRecord } from './record';
import { buildLocalReport, buildReportInput, mergeCloudReport } from './reportBuilder';
import type { ReportFacts } from './reportBuilder';
import { attemptNote, readAttempt, reportErrorText, waitingNote } from './reportProgress';

/** How often the "still waiting" note is looked at while the cloud writes the report. */
const PROGRESS_EVERY_MS = 1000;
const UPLOADED = 'the transcript, code versions, checklist and phrasing tips you approved';
const COACHED = 'the text of your turns, for the per-turn English coaching (part of the report you approved)';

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
  /** The coaching once it is known (null while it is being written or not asked for yet). */
  let coaching: Coaching | null = null;
  /** The one coaching request of this interview, once started. */
  let coachingRun: Promise<void> | null = null;
  let coachingUpload: 'none' | 'sent' | 'unanswered' = 'none';

  function facts(): ReportFacts {
    const view = store.get();
    const followUps: string[] = [];
    // Lead mode: the model asks follow-ups in its own words; the policy keeps which ones.
    const asked = memory.followUpsAsked.length > 0 ? memory.followUpsAsked : core.policy.view().followUpsAsked;
    for (const index of asked) {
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
        coaching: coachingUpload,
      },
      coaching,
    };
  }

  /**
   * Starts the coaching once (S5). `consented`: the user approved the report upload, so this call
   * may use the cloud; otherwise it stays on this device. Resolves when it is known, at most
   * COACHING_WAIT_MS after it started (a later answer is dropped: no coaching, null source).
   */
  function startCoaching(consented: boolean): Promise<void> {
    if (coachingRun) return coachingRun;
    const input = coachingInput({ problemTitle: problem.title, lines: store.get().lines, privateLineIds: memory.privateLineIds });
    if (input.turns.length === 0) {
      coaching = NO_COACHING;
      coachingRun = Promise.resolve();
      return coachingRun;
    }
    coachingRun = core.call('coachTurns', input, { capMs: COACHING_WAIT_MS, ...(consented ? { consented: true } : {}) })
      .then((result) => {
        if (!core.alive()) return;
        if (result.ok) {
          const source = result.value.source === 'cloud' ? 'cloud' : 'on_device';
          coaching = { items: coachedTurns(result.value.value?.items, input, store.get().lines), source };
          if (source === 'cloud') {
            coachingUpload = 'sent';
            core.privacy('cloud', 'Report coaching', COACHED);
          }
        } else {
          coaching = NO_COACHING;
          // Refused before any request (offline, no cloud here): nothing left this device.
          const err = result.reason === 'error' ? result.error : null;
          const nothingSent = result.reason === 'disposed' || (err instanceof AiUnavailableError && (!(err instanceof AiMissError)
            || err.reason === 'unavailable' || err.reason === 'refused' || err.reason === 'offline'));
          if (consented && !nothingSent) {
            coachingUpload = 'unanswered';
            core.privacy('cloud', 'Report coaching (no answer)', COACHED);
          }
          if (err !== null && !(err instanceof AiUnavailableError) && !(err instanceof AiAbortedError)) {
            console.warn('[session] the coaching could not be written', err);
          }
        }
        // An on-device report on screen gains it now; a cloud report waits for it (generate).
        refreshLocal();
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
    // Kept on this device: the coaching is written here too (or the cloud one already running is used).
    void startCoaching(false);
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
    // The coaching goes with the approved upload, in parallel with the report.
    const coached = startCoaching(true);
    const result = await core.call('finalReport', payload, { capMs, signal: cancel.signal, onAttempt });
    if (!core.alive()) return;
    // The report waits for the coaching (bounded by COACHING_WAIT_MS from its start).
    if (result.ok) await coached;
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
