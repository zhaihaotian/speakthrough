// Always-on speech input: keeps one English SpeechRecognition session alive, restarts it when
// Chrome ends it (about every 60 seconds, and after silence), and feeds turn-taking.
//
// "Nothing leaks from a pause" is enforced by never letting a recogniser run across a pause: the
// session is aborted when the pause begins and a fresh one starts after the last resume. A session
// that has been aborted is marked dead and everything it still reports is ignored.

import type { MicState, SpeechAvailability, SpeechInput, SpeechInputEvents } from '@/contracts';
import { Emitter } from '@/shared/emitter';
import { getRecognitionCtor, onDeviceSpeechStatus, realTimers } from './env';
import type { Timers } from './env';
import { applyPhrases, cleanPhrases } from './phrases';
import { createTurnTaking } from './turnTaking';
import type { TurnTakingConfig } from './turnTaking';

type PauseReason = 'tts' | 'zh' | 'user';

export interface SttEnv extends Timers {
  recognition: () => SpeechRecognitionStatic | null;
  turn?: Partial<TurnTakingConfig>;
}

const LANG = 'en-US';
/** A session that survives this long without an error proves the recogniser works again. */
const HEALTHY_MS = 1500;
/** How long to wait for `end` after abort() before letting go of the session. */
const END_WAIT_MS = 400;
const ERROR_AFTER_FAILURES = 3;
const BACKOFF_MS = [300, 600, 1200, 2400, 5000] as const;
/** A session that ends this soon is not restarted on the spot, so a recogniser that keeps giving up cannot spin. */
const QUICK_END_MS = 300;
const QUICK_RESTART_MS = 250;
/** start() resolves by then even if the permission prompt is still open. */
const START_SETTLE_MS = 8000;

interface Session {
  rec: SpeechRecognition;
  /** Aborted by us (pause, stop, stall): whatever it reports from now on is ignored. */
  dead: boolean;
  startedAt: number | null;
  gotResult: boolean;
  /** Chrome ended the session because nobody spoke: it listened, so it works. */
  noSpeech: boolean;
  error: SpeechRecognitionErrorCode | null;
  healthTimer: unknown;
  endTimer: unknown;
}

export function createSpeechInputWith(overrides: Partial<SttEnv> = {}): SpeechInput {
  const env: SttEnv = { ...realTimers, recognition: getRecognitionCtor, ...overrides };
  const emitter = new Emitter<SpeechInputEvents>();

  let state: MicState = env.recognition() ? 'off' : 'unsupported';
  let local = false;
  let wanted = false;
  let blocked = false;
  /** True while start() is still asking Chrome whether recognition can stay on this device. */
  let probing = false;
  let everStarted = false;
  let failures = 0;
  let phrases: string[] = [];
  let phrasesRejected = false;
  const pauses = new Map<PauseReason, number>();
  let session: Session | null = null;
  let restartTimer: unknown = null;
  /** The last session ended by itself almost as soon as it started. */
  let endedQuickly = false;
  let startGen = 0;
  let starting: Promise<void> | null = null;
  let onFirstOutcome: (() => void) | null = null;

  const turn = createTurnTaking(
    {
      interim: (text) => { emitter.emit('interim', text); },
      final: (utterance) => { emitter.emit('final', utterance); },
      speechStart: () => { emitter.emit('speechStart'); },
      // The words were emitted from an interim guess; a new session cannot deliver them again.
      stalled: () => { closeSession(); },
    },
    env,
    env.turn,
  );

  const isPaused = (): boolean => pauses.size > 0;

  function refreshState(): void {
    const next: MicState =
      !env.recognition() ? 'unsupported'
      : blocked ? 'denied'
      : !wanted ? 'off'
      : isPaused() ? 'paused'
      : failures >= ERROR_AFTER_FAILURES ? 'error'
      : everStarted ? 'listening'
      : 'starting';
    if (next !== state) {
      state = next;
      emitter.emit('state', next);
    }
    if (state !== 'starting') onFirstOutcome?.();
  }

  function cancelRestart(): void {
    if (restartTimer === null) return;
    env.clearTimeout(restartTimer);
    restartTimer = null;
  }

  function release(sess: Session): void {
    if (sess.healthTimer !== null) { env.clearTimeout(sess.healthTimer); sess.healthTimer = null; }
    if (sess.endTimer !== null) { env.clearTimeout(sess.endTimer); sess.endTimer = null; }
    sess.rec.onstart = null;
    sess.rec.onresult = null;
    sess.rec.onerror = null;
    sess.rec.onend = null;
  }

  function openSession(): void {
    const Ctor = env.recognition();
    if (!Ctor || !wanted || probing || isPaused() || session || restartTimer !== null) return;

    let rec: SpeechRecognition;
    try {
      rec = new Ctor();
      rec.lang = LANG;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      // Never set when Chrome did not confirm the pack: `false` keeps the browser's own default.
      if (local) rec.processLocally = true;
    } catch (err) {
      console.warn('[speech] could not create a recogniser', err);
      failures += 1;
      refreshState();
      scheduleRestart();
      return;
    }
    // Contextual biasing only exists for on-device recognition.
    if (local && !phrasesRejected) applyPhrases(rec, phrases);

    const sess: Session = {
      rec, dead: false, startedAt: null, gotResult: false, noSpeech: false, error: null, healthTimer: null, endTimer: null,
    };
    rec.onstart = () => { onStart(sess); };
    rec.onresult = (ev) => { onResult(sess, ev); };
    rec.onerror = (ev) => { onError(sess, ev); };
    rec.onend = () => { onEnd(sess); };
    session = sess;
    try {
      rec.start();
    } catch (err) {
      console.warn('[speech] recogniser did not start', err);
      if (session !== sess) return;
      release(sess);
      session = null;
      failures += 1;
      refreshState();
      scheduleRestart();
    }
  }

  function scheduleRestart(): void {
    if (!wanted || probing || isPaused() || session || restartTimer !== null) return;
    if (failures === 0 && !endedQuickly) {
      openSession();
      return;
    }
    const delay = failures === 0 ? QUICK_RESTART_MS : BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1] ?? 5000;
    restartTimer = env.setTimeout(() => {
      restartTimer = null;
      openSession();
    }, delay);
  }

  /** Aborts the live session. Its `end` (or the wait running out) lets the next one start. */
  function closeSession(): void {
    const sess = session;
    if (!sess || sess.dead) return;
    sess.dead = true;
    if (sess.healthTimer !== null) { env.clearTimeout(sess.healthTimer); sess.healthTimer = null; }
    sess.endTimer = env.setTimeout(() => {
      // Chrome sometimes never fires `end` after abort(). Let go so listening can recover.
      sess.endTimer = null;
      release(sess);
      if (session !== sess) return;
      session = null;
      scheduleRestart();
    }, END_WAIT_MS);
    try {
      sess.rec.abort();
    } catch {
      // abort() on a recogniser that never started; `end` will not come and the wait handles it.
    }
  }

  function onStart(sess: Session): void {
    if (sess.dead || session !== sess) return;
    sess.startedAt = env.now();
    everStarted = true;
    sess.healthTimer = env.setTimeout(() => {
      sess.healthTimer = null;
      if (session !== sess || sess.dead || sess.error) return;
      failures = 0;
      refreshState();
    }, HEALTHY_MS);
    refreshState();
  }

  function onResult(sess: Session, ev: SpeechRecognitionEvent): void {
    if (sess.dead || session !== sess) return;
    sess.gotResult = true;
    if (!everStarted || failures > 0) {
      // Words are the best proof that the recogniser works, with or without a `start` event.
      everStarted = true;
      failures = 0;
      refreshState();
    }
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      // A listener may pause or stop the input from inside an event; nothing more may get through.
      if (sess.dead) return;
      const result = ev.results[i];
      const best = result?.[0];
      if (!result || !best) continue;
      if (result.isFinal) turn.segment(best.transcript, best.confidence);
      // Chrome splits the unstable tail of a guess into a result of its own.
      else interim += ` ${best.transcript}`;
    }
    if (sess.dead) return;
    turn.interim(interim);
  }

  function onError(sess: Session, ev: SpeechRecognitionErrorEvent): void {
    if (sess.dead || session !== sess) return;
    const code = ev.error;
    if (code === 'no-speech') sess.noSpeech = true;
    if (code === 'no-speech' || code === 'aborted') return;
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      turn.flush();
      blocked = true;
      wanted = false;
      cancelRestart();
      closeSession();
      refreshState();
      return;
    }
    if (code === 'phrases-not-supported') phrasesRejected = true;
    sess.error = code;
    console.warn(`[speech] recogniser error: ${code}`);
  }

  function onEnd(sess: Session): void {
    const wasDead = sess.dead;
    const lived = sess.startedAt === null ? 0 : env.now() - sess.startedAt;
    release(sess);
    if (session !== sess) return;
    session = null;
    endedQuickly = false;
    if (!wasDead) {
      turn.sessionEnded();
      const healthy = !sess.error && (sess.gotResult || sess.noSpeech || lived >= HEALTHY_MS);
      failures = healthy ? 0 : failures + 1;
      endedQuickly = lived < QUICK_END_MS;
    }
    refreshState();
    scheduleRestart();
  }

  async function start(): Promise<void> {
    const Ctor = env.recognition();
    if (!Ctor) {
      refreshState();
      return;
    }
    if (wanted) {
      // Asked again while it is failing (the mic button): do not sit out the rest of the backoff.
      if (restartTimer !== null && !isPaused()) {
        cancelRestart();
        openSession();
      }
      return starting ?? undefined;
    }

    wanted = true;
    blocked = false;
    everStarted = false;
    failures = 0;
    endedQuickly = false;
    probing = true;
    const gen = ++startGen;
    refreshState();

    const run = (async () => {
      const status = await onDeviceSpeechStatus(Ctor, LANG, env);
      if (gen !== startGen) return;
      local = status === 'available';
      probing = false;
      if (isPaused()) return;
      await new Promise<void>((resolve) => {
        const settle = (): void => {
          env.clearTimeout(cap);
          if (onFirstOutcome === settle) onFirstOutcome = null;
          resolve();
        };
        const cap = env.setTimeout(settle, START_SETTLE_MS);
        onFirstOutcome = settle;
        openSession();
        refreshState();
      });
    })();
    starting = run;
    try {
      await run;
    } finally {
      if (starting === run) starting = null;
    }
  }

  function stop(): void {
    const wasWanted = wanted;
    // Words heard before the stop still count; they are emitted while the state still says so.
    if (wasWanted) turn.flush();
    else turn.reset();
    startGen += 1;
    wanted = false;
    blocked = false;
    probing = false;
    everStarted = false;
    failures = 0;
    // A pause left behind by a caller that was interrupted must not mute the next start().
    pauses.clear();
    cancelRestart();
    closeSession();
    refreshState();
    onFirstOutcome?.();
  }

  function pause(reason: PauseReason): void {
    const wasPaused = isPaused();
    pauses.set(reason, (pauses.get(reason) ?? 0) + 1);
    if (wasPaused) return;
    // Words heard before the pause still count. Everything after it is dropped with the session.
    if (wanted) turn.flush();
    cancelRestart();
    closeSession();
    refreshState();
  }

  function resume(reason: PauseReason): void {
    const count = pauses.get(reason);
    if (!count) return;
    if (count <= 1) pauses.delete(reason);
    else pauses.set(reason, count - 1);
    if (isPaused()) return;
    refreshState();
    // Waits for the aborted session's `end` when it is still closing.
    scheduleRestart();
  }

  async function availability(): Promise<SpeechAvailability> {
    const Ctor = env.recognition();
    if (!Ctor) return { supported: false, onDevice: 'unavailable' };
    const onDevice = await onDeviceSpeechStatus(Ctor, LANG, env);
    // Before a session, `local` reports what the next start() will use.
    if (!wanted) local = onDevice === 'available';
    return { supported: true, onDevice };
  }

  async function install(): Promise<boolean> {
    const Ctor = env.recognition();
    if (!Ctor || typeof Ctor.install !== 'function') return false;
    try {
      // No await before this call: Chrome only starts the download inside the user gesture.
      const installed = (await Ctor.install({ langs: [LANG], processLocally: true })) === true;
      if (installed && !wanted) local = true;
      return installed;
    } catch (err) {
      console.warn('[speech] installing the English speech pack failed', err);
      return false;
    }
  }

  function setPhrases(list: string[]): void {
    phrases = cleanPhrases(list);
    phrasesRejected = false;
    // Applied when the next recogniser session opens (at the latest about a minute from now).
  }

  return {
    get state() { return state; },
    get local() { return local; },
    availability,
    install,
    start,
    stop,
    pause,
    resume,
    setPhrases,
    on: (event, cb) => emitter.on(event, cb),
  };
}
