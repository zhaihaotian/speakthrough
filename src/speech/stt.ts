// Always-on speech input: keeps one English SpeechRecognition session alive, restarts it when
// Chrome ends it (about every 60 seconds, and after silence), and feeds turn-taking.
//
// v0.3: start() opens the app's own microphone in the click (sttAudio.ts): the one track feeds the
// recogniser (start(track), reused by every restart), the clip ring buffer and the VAD. Without it
// (no getUserMedia, a failed recorder) the recogniser opens its own microphone as in iteration 1.
// Words are never dropped on a stall: a stable interim is promoted (turnTaking.ts) and its late
// final is de-duplicated (sttResults.ts) instead of aborting the recogniser.
//
// "Nothing leaks from a pause" is enforced by never letting a recogniser listen across a pause: the
// session is aborted when the pause begins and a fresh one starts after the last resume. A session
// that has been aborted is marked dead and everything it still reports is ignored.
//
// The one session that may live through a pause is one that has not heard anything yet because
// the microphone prompt is still open: aborting it would make the next session ask again, once per
// interviewer line. It is dropped the moment the prompt is answered during a pause.

import type { AudioPath, MicState, PackState, SpeechAvailability, SpeechInput, SpeechInputEvents } from '@/contracts';
import { Emitter } from '@/shared/emitter';
import { browserCaptureDeps } from './capture/capture';
import type { CaptureDeps } from './capture/capture';
import type { VadConfig } from './capture/vad';
import { getRecognitionCtor, installSpeechPack, onDeviceSpeechStatus, realTimers } from './env';
import type { Timers } from './env';
import { queryMicPermission, watchMicPermission } from './micPermission';
import type { MicPermission, PermissionStatusLike } from './micPermission';
import { cleanPhrases } from './phrases';
import {
  END_WAIT_MS, GRANT_WAIT_MS, HEALTHY_MS, LANG, QUICK_END_MS, START_SETTLE_MS,
  abortQuietly, clearSessionTimers, createSession, micState, releaseSession, restartDelay,
} from './sttSession';
import type { Session } from './sttSession';
import { createSpeechAudio } from './sttAudio';
import { markPromoted, readResultsOnce } from './sttResults';
import { createTurnTaking } from './turnTaking';
import type { TurnTakingConfig } from './turnTaking';

type PauseReason = 'tts' | 'zh' | 'user';

export interface SttEnv extends Timers {
  recognition: () => SpeechRecognitionStatic | null;
  /** The microphone's PermissionStatus; null when this browser has no answer. */
  micPermission: () => Promise<PermissionStatusLike | null>;
  turn?: Partial<TurnTakingConfig>;
  /** The app-owned microphone (getUserMedia, AudioContext, worklet). Default: the browser's. */
  capture?: CaptureDeps;
  vad?: Partial<VadConfig>;
  /** Ask Chrome about the en-US pack at construction (the app's factory does; tests opt in). */
  probeOnCreate?: boolean;
}

export function createSpeechInputWith(overrides: Partial<SttEnv> = {}): SpeechInput {
  const env: SttEnv = { ...realTimers, recognition: getRecognitionCtor, micPermission: queryMicPermission, ...overrides };
  const emitter = new Emitter<SpeechInputEvents>();
  const audio = createSpeechAudio(env.capture ?? browserCaptureDeps(), env, {
    voice: (active) => { emitter.emit('voice', active); },
    audio: (path) => { emitter.emit('audio', path); },
  }, env.vad);
  /**
   * The last answer Chrome gave about the en-US on-device pack (availability(), called by the room
   * and Setup, or an earlier start()), so the Start click knows without awaiting whether it must
   * call install() inside the gesture. Unknown counts as "install": it returns at once when the
   * pack is there.
   */
  let knownStatus: PackState | null = null;
  if (env.probeOnCreate) {
    void onDeviceSpeechStatus(env.recognition(), LANG, env).then((s) => { knownStatus ??= s; });
  }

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
      // Those results' late finals must not say the same words again.
      promoted: () => { if (session && !session.dead) markPromoted(session.memory); },
    },
    env,
    env.turn,
  );

  const permission = watchMicPermission(() => env.micPermission(), onPermission);

  const isPaused = (): boolean => pauses.size > 0;

  /** The live session has not started because the user has not answered the permission prompt yet. */
  const awaitingPrompt = (): boolean =>
    !!session && !session.dead && session.startedAt === null && !session.gotResult && permission.state === 'prompt';

  function refreshState(): void {
    const next = micState({ supported: !!env.recognition(), blocked, wanted, paused: isPaused(), failures, everStarted });
    if (next !== state) {
      state = next;
      emitter.emit('state', next);
    }
    if (state !== 'starting') onFirstOutcome?.();
  }

  /** Listening is wanted (again), with nothing held against the recogniser. */
  function wantFresh(): void {
    wanted = true;
    blocked = false;
    everStarted = false;
    failures = 0;
    endedQuickly = false;
  }

  function cancelRestart(): void {
    if (restartTimer === null) return;
    env.clearTimeout(restartTimer);
    restartTimer = null;
  }

  function openSession(): void {
    const Ctor = env.recognition();
    if (!Ctor || !wanted || probing || isPaused() || session || restartTimer !== null) return;

    const openFailed = (what: string, err: unknown): void => {
      console.warn(`[speech] ${what}`, err);
      failures += 1;
      refreshState();
      scheduleRestart();
    };
    let sess: Session;
    try {
      sess = createSession(Ctor, local, phrasesRejected ? [] : phrases);
    } catch (err) {
      openFailed('could not create a recogniser', err);
      return;
    }
    const { rec } = sess;
    rec.onstart = () => { onStart(sess); };
    rec.onresult = (ev) => { onResult(sess, ev); };
    rec.onerror = (ev) => { onError(sess, ev); };
    rec.onend = () => { onEnd(sess); };
    session = sess;
    try {
      audio.startRecogniser(rec);
    } catch (err) {
      if (session !== sess) return;
      releaseSession(sess, env);
      session = null;
      openFailed('recogniser did not start', err);
    }
  }

  function scheduleRestart(): void {
    if (!wanted || probing || isPaused() || session || restartTimer !== null) return;
    const delay = restartDelay(failures, endedQuickly);
    if (delay === 0) {
      openSession();
      return;
    }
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
    clearSessionTimers(sess, env);
    sess.endTimer = env.setTimeout(() => {
      // Chrome sometimes never fires `end` after abort(). Let go so listening can recover.
      sess.endTimer = null;
      releaseSession(sess, env);
      if (session !== sess) return;
      session = null;
      scheduleRestart();
    }, END_WAIT_MS);
    abortQuietly(sess.rec);
  }

  function onStart(sess: Session): void {
    if (sess.dead || session !== sess) return;
    if (isPaused()) {
      // It waited for the permission prompt through a pause and the answer came in the middle of it.
      closeSession();
      return;
    }
    sess.startedAt = env.now();
    if (sess.grantTimer !== null) { env.clearTimeout(sess.grantTimer); sess.grantTimer = null; }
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
    if (isPaused()) {
      closeSession();
      return;
    }
    sess.gotResult = true;
    if (!everStarted || failures > 0) {
      // Words are the best proof that the recogniser works, with or without a `start` event.
      everStarted = true;
      failures = 0;
      refreshState();
    }
    // A listener may pause or stop the input from inside an event; nothing more may get through.
    if (sess.dead) return;
    const before = sess.memory.lastInterim;
    let finals = false;
    const interim = readResultsOnce(ev, sess.memory, (text, confidence) => {
      finals = true;
      turn.segment(text, confidence);
      return !sess.dead;
    });
    if (interim === null) return;
    sess.memory.lastInterim = interim;
    if (finals || interim !== before) audio.noteText(env.now());
    turn.interim(interim);
  }

  function onError(sess: Session, ev: SpeechRecognitionErrorEvent): void {
    if (sess.dead || session !== sess) return;
    const code = ev.error;
    if (code === 'no-speech') sess.noSpeech = true;
    if (code === 'no-speech' || code === 'aborted') return;
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      refuse();
      return;
    }
    if (code === 'phrases-not-supported') phrasesRejected = true;
    sess.error = code;
    console.warn(`[speech] recogniser error: ${code}`);
  }

  /** The microphone was refused: no more attempts until the user asks again or allows it after all. */
  function refuse(): void {
    const gen = startGen;
    turn.flush();
    // A listener stopped the input from inside that last final: it stays stopped.
    if (gen !== startGen) return;
    blocked = true;
    wanted = false;
    cancelRestart();
    closeSession();
    refreshState();
  }

  /** The user changed the microphone permission: in the prompt, the address bar or the site settings. */
  function onPermission(next: MicPermission): void {
    if (next === 'denied') {
      if (wanted) refuse();
      return;
    }
    if (next !== 'granted') return;
    if (blocked) {
      // Allowed after a refusal: listen without asking for another click on the microphone button.
      wantFresh();
      refreshState();
      if (!audio.holding && env.capture?.getUserMedia !== null && audio.path.capture !== 'recogniserOnly') {
        // The app's own microphone was the one refused: open it now (no prompt once allowed).
        probing = true;
        const gen = startGen;
        void audio.open().then((outcome) => {
          if (gen !== startGen) return;
          probing = false;
          if (outcome.kind === 'denied') refuse();
          else scheduleRestart();
        });
        return;
      }
      // Waits for the refused session's `end` when it is still closing.
      scheduleRestart();
      return;
    }
    const sess = session;
    if (!wanted || !sess || sess.dead || sess.startedAt !== null || sess.grantTimer !== null) return;
    if (isPaused()) {
      // The session that waited for the prompt would start listening in the middle of the pause.
      closeSession();
      return;
    }
    // It should start by itself now. If Chrome lost it while the prompt was open, a new one will.
    sess.grantTimer = env.setTimeout(() => {
      sess.grantTimer = null;
      if (session === sess && !sess.dead && sess.startedAt === null && !sess.gotResult) closeSession();
    }, GRANT_WAIT_MS);
  }

  function onEnd(sess: Session): void {
    const wasDead = sess.dead;
    const lived = sess.startedAt === null ? 0 : env.now() - sess.startedAt;
    releaseSession(sess, env);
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

  function start(): Promise<void> {
    const Ctor = env.recognition();
    if (!Ctor) {
      refreshState();
      return Promise.resolve();
    }
    if (wanted) {
      // Asked again while it is failing (the mic button): do not sit out the rest of the backoff.
      if (restartTimer !== null && !isPaused()) {
        cancelRestart();
        openSession();
      }
      return starting ?? Promise.resolve();
    }

    // The click, before anything is awaited: the interview's one getUserMedia, the speech pack
    // (measured: a new origin says 'downloadable' and start() fails until install() runs in a
    // gesture) and the AudioContext's resume(), all inside capture/open.
    const opened = audio.holding ? null : audio.open();
    const installing = knownStatus === 'available' ? null : installSpeechPack(Ctor, LANG);

    wantFresh();
    probing = true;
    const gen = ++startGen;
    permission.watch();
    refreshState();

    // An open microphone prompt must not hold start() for ever: it resolves at the cap and the
    // recogniser opens whenever the prompt is answered.
    let releaseEarly = (): void => {};
    const early = new Promise<void>((resolve) => { releaseEarly = resolve; });
    const promptCap = opened ? env.setTimeout(releaseEarly, START_SETTLE_MS) : null;

    const run = (async () => {
      if (opened) {
        const outcome = await opened;
        if (promptCap !== null) env.clearTimeout(promptCap);
        if (gen !== startGen) return;
        if (outcome.kind === 'denied') {
          probing = false;
          refuse();
          return;
        }
      }
      // Measured: install() in the click makes a 'downloadable' pack 'available' at once. Asked
      // again rather than assumed: audio stays on the device only when Chrome says so.
      if (installing) await installing;
      const status = await onDeviceSpeechStatus(Ctor, LANG, env);
      knownStatus = status;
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
    const settled = Promise.race([run, early]);
    starting = settled;
    void settled.then(() => { if (starting === settled) starting = null; });
    return settled;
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
    audio.setGate(false);
    permission.unwatch();
    cancelRestart();
    closeSession();
    // The interview is over: the track ends here and the next start() asks for a new one.
    audio.close();
    refreshState();
    onFirstOutcome?.();
  }

  function pause(reason: PauseReason): void {
    const wasPaused = isPaused();
    pauses.set(reason, (pauses.get(reason) ?? 0) + 1);
    // The interviewer's voice and held Chinese must not count as the candidate speaking.
    audio.setGate(true);
    if (!wasPaused) {
      // Words heard before the pause still count. Everything after it is dropped with the session.
      if (wanted) turn.flush();
      cancelRestart();
    }
    // A session that still waits for the permission prompt has heard nothing and may wait on.
    // Not for Chinese help: that runs a recogniser of its own, and Chrome runs one at a time.
    if (reason === 'zh' || !awaitingPrompt()) closeSession();
    if (!wasPaused) refreshState();
  }

  function resume(reason: PauseReason): void {
    const count = pauses.get(reason);
    if (!count) return;
    if (count <= 1) pauses.delete(reason);
    else pauses.set(reason, count - 1);
    if (isPaused()) return;
    audio.setGate(false);
    refreshState();
    // A session that waited through the pause may only go on while the prompt is still open:
    // once the microphone is allowed it may already have heard what was said during the pause.
    if (!awaitingPrompt()) closeSession();
    // Waits for the aborted session's `end` when it is still closing.
    scheduleRestart();
  }

  async function availability(): Promise<SpeechAvailability> {
    const Ctor = env.recognition();
    if (!Ctor) return { supported: false, onDevice: 'unavailable' };
    const onDevice = await onDeviceSpeechStatus(Ctor, LANG, env);
    knownStatus = onDevice;
    // Before a session, `local` reports what the next start() will use.
    if (!wanted) local = onDevice === 'available';
    return { supported: true, onDevice };
  }

  async function install(): Promise<boolean> {
    // No await before this call: Chrome only starts the download inside the user gesture.
    const installed = await installSpeechPack(env.recognition(), LANG);
    if (installed) knownStatus = 'available';
    if (installed && !wanted) local = true;
    return installed;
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
    lastVoiceAt: () => audio.lastVoiceAt(),
    clip: (from, to) => audio.clip(from, to),
    get audio(): AudioPath { return audio.path; },
  };
}
