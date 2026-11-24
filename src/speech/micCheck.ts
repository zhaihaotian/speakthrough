// Setup's mic check (P1): say one sentence, see what the draft recogniser wrote and what Gemini
// Nano heard in the same audio. Its own short capture (not the interview's), released as soon as
// the clip is cut. The clip goes to hearTurn with engines ['device'] only: audio never leaves the
// device.

import type { AiClient, MicCheck, MicCheckResult, Unsubscribe } from '@/contracts';
import { browserCaptureDeps, createAudioCapture } from './capture/capture';
import type { AudioCapture, CaptureDeps } from './capture/capture';
import { getRecognitionCtor, installSpeechPack, noop, onDeviceSpeechStatus, realTimers } from './env';
import type { Timers } from './env';
import { applyPhrases } from './phrases';

export interface MicCheckEnv extends Timers {
  capture: CaptureDeps;
  recognition: () => SpeechRecognitionStatic | null;
}

/** It listens this long at most, then stops by itself. */
export const MIC_CHECK_MAX_MS = 10_000;
/** After stop(), how long to wait for the recogniser's last final (it only comes after stop()). */
const LAST_FINAL_MS = 1200;
const LANG = 'en-US';

export const MIC_CHECK_PROBLEMS = {
  denied: 'The microphone is blocked for this site. Allow it in the address bar and try again.',
  noAudio: 'No audio was recorded, so the on-device model could not listen.',
  noModel: 'The on-device model could not hear the clip on this machine. Your words will be written by the browser recogniser only.',
  notStarted: 'The check was not started.',
  noRecogniser: 'The browser recogniser is not on this device yet, so no draft was written. Nothing was sent to a server.',
} as const;

export function createMicCheckWith(
  deps: { ai: AiClient; vocabulary: string[] },
  overrides: Partial<MicCheckEnv> = {},
): MicCheck {
  const env: MicCheckEnv = {
    ...realTimers,
    recognition: getRecognitionCtor,
    capture: overrides.capture ?? browserCaptureDeps(),
    ...overrides,
  };
  const drafts = new Set<(text: string) => void>();
  let capture: AudioCapture | null = null;
  let rec: SpeechRecognition | null = null;
  let finals: string[] = [];
  let interim = '';
  let startedAt = 0;
  let denied = false;
  let recEnded = false;
  let endWaiters: (() => void)[] = [];
  let autoStop: unknown = null;
  let stopping: Promise<MicCheckResult> | null = null;
  let disposed = false;
  /** The speech pack install started in the click; the recogniser only runs once it is on the device. */
  let installing: Promise<boolean> = Promise.resolve(false);
  /** Set when the draft recogniser could not run on the device (it never runs on a server). */
  let draftProblem: string | null = null;
  /** Cancels the on-device hearing call when the check is disposed (Setup left). */
  let hearing: AbortController | null = null;

  const draft = (): string => [...finals, interim].map((t) => t.trim()).filter(Boolean).join(' ');

  function publish(): void {
    const text = draft();
    for (const cb of [...drafts]) {
      try { cb(text); } catch (err) { console.error('[speech] mic check draft listener threw', err); }
    }
  }

  function wakeEnd(): void {
    recEnded = true;
    const w = endWaiters;
    endWaiters = [];
    for (const f of w) f();
  }

  function detachRec(): void {
    if (!rec) return;
    rec.onresult = null;
    rec.onend = null;
    rec.onerror = null;
  }

  async function openRecogniser(track: MediaStreamTrack | null): Promise<void> {
    const Ctor = env.recognition();
    if (!Ctor || disposed || stopping) return;
    await installing;
    if (disposed || stopping) return;
    // Rule 8: the microphone audio never leaves the device. Without the on-device pack there is no
    // draft at all, never Chrome's server recogniser; the hearing check still runs.
    const local = (await onDeviceSpeechStatus(Ctor, LANG, env)) === 'available';
    if (disposed || stopping) return;
    if (!local) {
      draftProblem = MIC_CHECK_PROBLEMS.noRecogniser;
      return;
    }
    const r = new Ctor();
    r.lang = LANG;
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.processLocally = true;
    applyPhrases(r, deps.vocabulary);
    r.onresult = (ev) => {
      let next = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const result = ev.results[i];
        const best = result?.[0];
        if (!result || !best) continue;
        if (result.isFinal) finals.push(best.transcript);
        else next += ` ${best.transcript}`;
      }
      interim = next;
      publish();
    };
    r.onerror = () => {};
    r.onend = () => { wakeEnd(); };
    rec = r;
    recEnded = false;
    try {
      if (track) {
        try {
          r.start(track);
          return;
        } catch {
          // Falls through to the recogniser's own microphone.
        }
      }
      r.start();
    } catch (err) {
      console.warn('[speech] mic check recogniser did not start', err);
      wakeEnd();
    }
  }

  async function start(): Promise<void> {
    if (disposed || capture) return;
    stopping = null;
    denied = false;
    const own = createAudioCapture(env.capture, env, { voice: noop, status: noop });
    // First thing in the click: the microphone (and the context's resume()).
    const opened = own.open();
    // Also in the click, before any await: Chrome only installs (or enables for this origin) the
    // speech pack inside a user gesture; until then it says 'downloadable' even when it is on disk.
    installing = installSpeechPack(env.recognition(), LANG);
    draftProblem = null;
    capture = own;
    startedAt = env.now();
    finals = [];
    interim = '';
    autoStop = env.setTimeout(() => { autoStop = null; void stop(); }, MIC_CHECK_MAX_MS);
    const outcome = await opened;
    if (outcome.kind === 'denied') {
      denied = true;
      return;
    }
    await openRecogniser(outcome.kind === 'track' ? outcome.track : null);
  }

  function waitForEnd(): Promise<void> {
    if (!rec || recEnded) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = env.setTimeout(() => {
        endWaiters = endWaiters.filter((w) => w !== done);
        resolve();
      }, LAST_FINAL_MS);
      function done(): void {
        env.clearTimeout(timer);
        resolve();
      }
      endWaiters.push(done);
    });
  }

  async function hear(own: AudioCapture, endedAt: number): Promise<MicCheckResult> {
    if (denied) return { draft: '', heard: null, lang: null, problem: MIC_CHECK_PROBLEMS.denied };
    const clip = await own.clip(startedAt, endedAt);
    const reason = own.reason;
    // The audio is cut: the microphone is released now, not at dispose().
    own.close();
    if (!clip) return { draft: draft(), heard: null, lang: null, problem: reason ?? MIC_CHECK_PROBLEMS.noAudio };
    const controller = new AbortController();
    hearing = controller;
    try {
      const result = await deps.ai.run('hearTurn', {
        audio: clip,
        durationMs: Math.max(0, endedAt - startedAt),
        vocabulary: deps.vocabulary.slice(0, 80),
        purpose: 'turn',
      }, { engines: ['device'], signal: controller.signal });
      const text = result.value.text.trim();
      if (!text) return { draft: draft(), heard: null, lang: null, problem: MIC_CHECK_PROBLEMS.noModel };
      return { draft: draft(), heard: text, lang: result.value.lang, problem: draftProblem };
    } catch {
      return { draft: draft(), heard: null, lang: null, problem: MIC_CHECK_PROBLEMS.noModel };
    } finally {
      if (hearing === controller) hearing = null;
    }
  }

  function stop(): Promise<MicCheckResult> {
    if (stopping) return stopping;
    const own = capture;
    if (!own) return Promise.resolve({ draft: '', heard: null, lang: null, problem: MIC_CHECK_PROBLEMS.notStarted });
    if (autoStop !== null) { env.clearTimeout(autoStop); autoStop = null; }
    const endedAt = env.now();
    stopping = (async () => {
      const clipping = hear(own, endedAt);
      // stop(), not abort(): the last sentence's final only comes after stop() (measured).
      try { rec?.stop(); } catch { /* never started */ }
      await waitForEnd();
      if (interim) finals.push(interim);
      interim = '';
      detachRec();
      const result = await clipping;
      rec = null;
      // A later start() is a new check.
      if (capture === own) capture = null;
      return { ...result, draft: denied ? '' : draft() };
    })();
    return stopping;
  }

  function dispose(): void {
    disposed = true;
    hearing?.abort();
    hearing = null;
    if (autoStop !== null) { env.clearTimeout(autoStop); autoStop = null; }
    detachRec();
    try { rec?.abort(); } catch { /* never started */ }
    rec = null;
    capture?.close();
    drafts.clear();
    wakeEnd();
  }

  return {
    start,
    stop,
    onDraft(cb): Unsubscribe {
      drafts.add(cb);
      return () => { drafts.delete(cb); };
    },
    dispose,
  };
}
