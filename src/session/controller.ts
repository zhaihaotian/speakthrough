// The conductor of one interview: builds the parts, wires speech, the editor and the clock to
// the policy, and exposes the SessionStore the room and the report screen render.

import { totalSecFor } from '@/contracts';
import type { CreatePolicy, SessionActions, SessionDeps, SessionStore } from '@/contracts';
import { uid } from '@/shared/format';
import { createCoach } from './coach';
import { createCodeWork } from './codeWork';
import { QUIET_MS, createCore } from './core';
import { createEffects } from './effects';
import { createMic } from './mic';
import { startLines } from './prefetch';
import { createQueue } from './queue';
import { createReportFlow } from './reportFlow';
import { createStore, initialView } from './store';
import { createTimers } from './timers';
import { UNPROMPTED } from './types';
import type { Origin, Ports, Step } from './types';
import { createClassifier, createPipeline } from './utterances';
import type { Pipeline } from './utterances';
import { createV3, isV3 } from './v3';
import type { V3 } from './v3';
import { createVoice } from './voice';
import { createLeadActor } from './lead/actor';
import type { LeadActor } from './lead/actor';
import { isMostlyChinese } from './coach';

const TICK_MS = 1000;
/** The policy hears about edits at most this often. */
const CODE_EVENT_GAP_MS = 2000;
/**
 * Start waits this long at most for the microphone (wave 4, decision 5). An unanswered permission
 * question held the overlay for more than 35 s on the device: after this the interview starts in
 * typed mode, and the microphone joins when the permission arrives.
 */
export const MIC_WAIT_MS = 6000;
const MIC_PROMPT_POLL_MS = 250;
export const TYPED_MODE_NOTE = 'The microphone is not ready yet, so you can type your answers. If the browser asks, allow the microphone and it turns on.';
// The clock is held back from the policy while the candidate talks, but never for longer than
// this many seconds (background noise must not stop time). It has to stay above the recogniser's
// long-speech flush (about 45 s), so that even an unbroken monologue reaches the policy first.
const MAX_HELD_TICKS = 60;

/** A button was pressed: answer as soon as the candidate is not mid-sentence. */
const PRESSED: Origin = { lineId: null, text: null, quietMs: 0 };

export interface ControllerOptions {
  createPolicy: CreatePolicy;
  /** Epoch clock for the record's start time (default Date.now). */
  wallClock?: () => number;
}

function safely(what: string, fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.warn(`[session] could not ${what}`, err);
  }
}

function inBackground(what: string, fn: () => Promise<unknown>): void {
  Promise.resolve().then(fn).catch((err: unknown) => { console.warn(`[session] could not ${what}`, err); });
}

function nonBlankLines(code: string): number {
  return code.split('\n').filter((line) => line.trim() !== '').length;
}

export function createController(deps: SessionDeps, options: ControllerOptions): SessionStore {
  const routing = deps.routing();
  const totalSec = totalSecFor(deps.style.format);
  const policy = options.createPolicy({
    problem: deps.problem,
    style: deps.style,
    config: {
      totalSec,
      stuckAfterSec: routing.interviewer.stuckAfterSec,
      warnAtSecLeft: routing.interviewer.warnAtSecLeft,
      maxHintLevel: routing.interviewer.maxHintLevel,
    },
  });
  const store = createStore(initialView(deps, uid('session')));
  const timers = createTimers(deps);
  // v0.3 (interviewMode 'hybrid'): the turn path. Otherwise the iteration-1 path, unchanged.
  const v3on = isV3(deps.interviewMode);
  const core = createCore({ deps, store, timers, policy, precise: v3on });
  const { memory } = core;
  const queue = createQueue((err) => { console.error('[session] an event could not be handled', err); });
  // v0.3: the echo filter drops words only while a line is actually playing.
  const voice = createVoice(core, v3on ? { echoTailMs: 0 } : {});
  const coach = createCoach(core, voice);
  // Lead mode (SessionDeps.interviewer 'lead', v0.3 path only): the model interviewer.
  const lead: LeadActor | null = v3on && deps.interviewer === 'lead'
    ? createLeadActor(core, (make, origin) => ports.enqueue(make, origin))
    : null;
  const v3: V3 | null = v3on
    ? createV3(core, { voice, coach, queue, classifier: createClassifier(core), dispatch: (event, origin) => pipeline.dispatch(event, origin), lead })
    : null;

  // The pipeline and the effects need each other: effects feed results back as new events.
  const ports: Ports = {
    dispatch: (event, origin) => pipeline.dispatch(event, origin),
    // v0.3: late results wait for the turn in flight (Ordering 3).
    enqueue: (make, origin) => (v3 ? v3.flow.deliver(make, origin) : pipeline.enqueue(make, origin)),
  };
  const flow = createReportFlow(core, { stopLive: () => stopLive(true) });
  const code = createCodeWork(core, ports, { background: v3on });
  const effects = createEffects(core, {
    voice, code, ports, finish: flow.finish, silenceTip: coach.silenceTip, ...(v3 ? { outbox: v3.outbox } : {}),
    ...(lead ? { act: (step: Step) => lead.act(step) } : {}),
  });
  const pipeline: Pipeline = createPipeline({ core, queue, coach, effects: () => effects });

  const unsubs: (() => void)[] = [
    deps.meter.subscribe(() => { if (core.alive()) core.syncMeter(); }),
    deps.runner.onStatus((status) => { if (core.alive()) store.patch({ runner: status }); }),
  ];
  core.syncMeter();
  const mic = createMic(core, voice, (text) => {
    flushCode();
    pipeline.utterance(text, false);
  }, { turns: v3on });

  let stopTick: (() => void) | null = null;
  let cancelCodeTimer: (() => void) | null = null;
  let codeDirty = false;
  let lastCodeEventAt = Number.NEGATIVE_INFINITY;
  let doneQueued = false;
  let endPresses = 0;
  let heldTicks = 0;
  let liveStopped = false;

  /** Tells the policy about edits not reported yet, so later events never overtake them. */
  function flushCode(): void {
    cancelCodeTimer?.();
    cancelCodeTimer = null;
    if (!codeDirty || !core.live()) return;
    codeDirty = false;
    lastCodeEventAt = timers.now();
    pipeline.enqueue(() => {
      const current = store.get().code;
      return { kind: 'codeChanged', at: core.eventAt(), lines: nonBlankLines(current), chars: current.length };
    }, UNPROMPTED);
  }

  function onTick(): void {
    if (!core.live()) return;
    store.patch({ elapsedSec: core.nowSec(), offline: !deps.online() });
    // The policy reads silence from the clock. While the candidate is in the middle of saying
    // something it has not heard yet, it must not conclude "stuck" or interrupt with the time:
    // the tick waits until they pause, and their sentence reaches the policy first.
    if (!voice.isQuiet(QUIET_MS) && heldTicks < MAX_HELD_TICKS) {
      heldTicks += 1;
      return;
    }
    heldTicks = 0;
    pipeline.tick();
  }

  /**
   * Lets go of everything the live interview holds. The microphone and the voice are shared with
   * the next session. `keepLastWords`: the report wants what the candidate was still saying.
   */
  function stopLive(keepLastWords: boolean): void {
    if (liveStopped) return;
    liveStopped = true;
    stopTick?.();
    stopTick = null;
    cancelCodeTimer?.();
    cancelCodeTimer = null;
    queue.clear();
    voice.stop();
    v3?.closing(keepLastWords);
    mic.shutdown(keepLastWords);
    v3?.stop();
    coach.shutdown();
  }

  const actions: SessionActions = {
    async start() {
      if (!core.alive() || store.get().status !== 'idle') return;
      store.patch({ status: 'preparing' });
      try {
        // The opening is spoken as soon as the microphone has answered: fetch its audio meanwhile.
        voice.prefetch(startLines(deps.problem, totalSec));
        mic.listen();
        if (!v3) safely('set the speech phrases', () => deps.speech.setPhrases(deps.problem.speechPhrases));

        // Called inside the click itself: the browser only opens the microphone from a user gesture.
        // It goes before everything else that wants the gesture (v3.start warms up Chinese help,
        // whose install() can use up the click's activation: seen in the v0.3 end-to-end run, where
        // the en-US pack install then failed with NotAllowedError).
        let listening: Promise<void>;
        try {
          listening = deps.speech.start();
        } catch (err) {
          listening = Promise.reject(err);
        }
        inBackground('load Python', () => deps.runner.preload());
        inBackground('warm up the on-device model', () => deps.ai.warmUp());
        if (v3) v3.start();
        core.refreshMic();
        // Everything above uses the click; nothing that needs it may move below this wait.
        const waitUntil = timers.now() + MIC_WAIT_MS;
        const started = await timers.withTimeout(listening, MIC_WAIT_MS);
        if (!core.alive() || store.get().status !== 'preparing') return;
        // Denied or unsupported is not an error here: the pill says so and typing still works.
        if (!started.ok && started.reason === 'error') console.warn('[session] the microphone did not start', started.error);
        // start() can settle before the permission question is answered: the state says so.
        while (deps.speech.state === 'starting' && timers.now() < waitUntil) {
          await timers.sleep(MIC_PROMPT_POLL_MS);
          if (!core.alive() || store.get().status !== 'preparing') return;
        }
        if (deps.speech.state === 'starting') core.addLine({ who: 'system', text: TYPED_MODE_NOTE });

        memory.startMs = timers.now();
        memory.startedAt = (options.wallClock ?? Date.now)();
        store.patch({ status: 'live', elapsedSec: 0, offline: !deps.online() });
        mic.noteSpeech();
        core.refreshMic();
        stopTick = timers.every(TICK_MS, onTick);
        pipeline.enqueue(() => ({ kind: 'start', at: core.eventAt() }), PRESSED);
      } catch (err) {
        // Something unexpected broke before the interview began: back to the Start button, so
        // the user can try again, and let the screen show what happened.
        if (core.alive() && store.get().status === 'preparing') {
          mic.shutdown(false);
          store.patch({ status: 'idle', mic: 'off' });
        }
        throw err;
      }
    },

    setCode(next) {
      const { status, code: current } = store.get();
      if (!core.alive() || status === 'finishing' || status === 'ended' || current === next) return;
      store.patch({ code: next });
      if (!core.live()) return;
      v3?.codeChanged();
      codeDirty = true;
      if (cancelCodeTimer) return;
      const wait = lastCodeEventAt + CODE_EVENT_GAP_MS - timers.now();
      if (wait <= 0) flushCode();
      else cancelCodeTimer = timers.after(wait, flushCode);
    },

    async run() {
      flushCode();
      await code.run();
    },

    addCustomInput(text) {
      const input = text.trim();
      if (!core.alive() || input === '' || store.get().customInputs.includes(input)) return;
      store.update((view) => ({ ...view, customInputs: [...view.customInputs, input] }));
    },

    removeCustomInput(index) {
      if (!core.alive() || index < 0 || index >= store.get().customInputs.length) return;
      store.update((view) => ({ ...view, customInputs: view.customInputs.filter((_, i) => i !== index) }));
    },

    done() {
      // A second press while the tests are still running would only save the same version twice.
      if (!core.live() || doneQueued || store.get().judging) return;
      doneQueued = true;
      flushCode();
      void queue.push(async () => {
        doneQueued = false;
        await pipeline.dispatch({ kind: 'doneButton', at: core.eventAt() }, PRESSED);
      });
    },

    ask(lineId) {
      flushCode();
      // v0.3: Ask / Ctrl+Enter closes the open turn at once (closedBy 'ask').
      if (v3 && lineId === undefined && v3.turns.ask()) return;
      pipeline.ask(lineId);
    },

    say(text) {
      flushCode();
      if (v3) {
        const typed = text.trim();
        if (typed === '' || !core.live()) return;
        // Chinese in the message box is a request for English help, as in iteration 1.
        if (isMostlyChinese(typed)) {
          coach.zhText(typed).catch((err: unknown) => { console.warn('[session] English help failed', err); });
          return;
        }
        v3.turns.typed(typed);
        return;
      }
      pipeline.utterance(text, true);
    },

    replay(lineId, rate) {
      effects.replay(lineId, rate ?? 1);
    },

    zhBegin() {
      if (v3) v3.zh.begin();
      else coach.zhBegin();
    },

    zhEnd() {
      const ending = v3 ? v3.zh.end() : coach.zhEnd();
      ending.catch((err: unknown) => { console.warn('[session] Chinese help failed', err); });
    },

    zhText(text) {
      coach.zhText(text).catch((err: unknown) => { console.warn('[session] English help failed', err); });
    },

    toggleMic() {
      mic.toggle();
    },

    setVoiceMuted(muted) {
      if (!core.alive()) return;
      safely('mute the voice', () => deps.speaker.setMuted(muted));
      if (muted) voice.stop();
      store.patch({ voiceMuted: muted });
    },

    end() {
      if (!core.live()) return;
      endPresses += 1;
      // Whatever the interviewer is saying, the candidate asked to stop.
      voice.stop();
      if (endPresses > 1 || store.get().wrapUp || policy.view().phase === 'wrapUp') {
        // A second press, or a press once the wrap-up has begun (`view.wrapUp`: the button then
        // reads "Skip to report"), means "straight to the report", whatever the queue is busy with.
        flow.finish();
        return;
      }
      flushCode();
      void queue.push(() => pipeline.dispatch({ kind: 'endPressed', at: core.eventAt() }, PRESSED));
    },

    confirmReport() {
      flow.confirm();
    },

    declineReport() {
      flow.decline();
    },

    retryReport() {
      flow.retry();
    },

    setDebug(enabled) {
      if (!core.alive()) return;
      store.update((view) => (view.debug.enabled === enabled ? view : {
        ...view,
        debug: {
          ...view.debug,
          enabled,
          // Hidden notes and hidden-test results are only in the view while the demo panels are on.
          notes: enabled ? deps.problem.hidden : null,
          lastJudge: enabled ? memory.lastJudge : null,
        },
      }));
    },

    dispose() {
      if (!core.alive()) return;
      stopLive(false);
      voice.stop();
      core.abort();
      timers.dispose();
      for (const off of unsubs.splice(0)) off();
    },
  };

  return { getState: store.get, subscribe: store.subscribe, actions };
}
