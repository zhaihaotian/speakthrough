// The interviewer's voice. The natural cloud voice (Gemini TTS, streamed) is tried first; when it
// is not there in time the same line is spoken by the browser's own voice, so the interviewer
// always answers promptly, online or not.

import { AiAbortedError } from '@/contracts';
import type { CreateSpeaker, SpeakOpts, Speaker, SpeakerState, SpokenInfo } from '@/contracts';
import { Emitter } from '@/shared/emitter';
import { browserSynth, speakWithBrowser } from './browserVoice';
import type { SynthLike } from './browserVoice';
import { fromAudioBuffer, playVoice } from './cloudPlayer';
import type { AudioContextLike, CloudPlayback } from './cloudPlayer';
import { createDeviceVoiceProbe } from './deviceVoice';
import { noop, realTimers } from './env';
import type { Timers } from './env';
import { cleanLine, restAfter } from './sentences';
import { createPrefetcher } from './voicePrefetch';
import { createVoiceStore } from './voiceStore';

export interface TtsEnv extends Timers {
  /** Creates the AudioContext. null when this browser has no Web Audio. */
  audioContext: () => AudioContextLike | null;
  /** The browser voice. null when this browser has no speechSynthesis. */
  synth: () => SynthLike | null;
}

type SpeakerDeps = Parameters<CreateSpeaker>[0];

/**
 * The cloud voice has this long to produce its first audio before the browser voice takes the
 * line. Measured on the dev machine (Chrome 158, 2026-11-23): 0.8 s to the first audio.
 */
export const FIRST_AUDIO_MS = 1500;
/**
 * The least time a suspended AudioContext gets to start running once a line's audio is ready. It
 * always has until the line's first-audio deadline: a context that was only just created needs a
 * moment to open the audio device, and a line whose audio was prefetched is ready at once.
 */
const RESUME_WAIT_MS = 250;
const MIN_RATE = 0.5;
const MAX_RATE = 2;

function createAudioContext(): AudioContextLike | null {
  const g = globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  return Ctor ? new Ctor({ latencyHint: 'interactive' }) : null;
}

interface Line {
  /** What has actually been heard of this line so far. */
  spoke: SpokenInfo['voice'];
  /** env.now() when speak() was called: the start of its time to first audio. */
  askedAt: number;
  done: boolean;
  /** Silence whatever is playing; run only when the line is cut off. */
  halt: () => void;
  /** Timers and subscriptions of the line; run whenever it ends. */
  cleanup: () => void;
  resolve: (info: SpokenInfo) => void;
}

export function createSpeakerWith(deps: SpeakerDeps, overrides: Partial<TtsEnv> = {}): Speaker {
  const env: TtsEnv = { ...realTimers, audioContext: createAudioContext, synth: browserSynth, ...overrides };
  const emitter = new Emitter<{ state: (state: SpeakerState) => void }>();

  let state: SpeakerState = 'idle';
  let muted = false;
  let mode: 'cloud' | 'browser' = 'cloud';
  let ctx: AudioContextLike | null = null;
  /** This browser turned out to have no usable Web Audio: cloud audio could not be played. */
  let audioMissing = false;
  let current: Line | null = null;

  function setState(next: SpeakerState): void {
    if (next === state) return;
    state = next;
    emitter.emit('state', next);
    // Prefetching stands back while a line waits for its audio; it may go on now.
    if (state !== 'loading') prefetcher.pump();
  }

  /** The shared AudioContext, created on first use (Chrome wants a user gesture before audio). */
  function audio(): AudioContextLike | null {
    if (!ctx || ctx.state === 'closed') {
      try {
        ctx = env.audioContext();
      } catch (err) {
        console.warn('[speech] Web Audio is not usable', err);
        ctx = null;
      }
      audioMissing = ctx === null;
    }
    // Asked on every line: a context created before the first gesture starts suspended.
    if (ctx && ctx.state !== 'running') void resume(ctx).catch(noop);
    return ctx;
  }

  /** resume() as a promise that also carries a synchronous throw. */
  function resume(context: AudioContextLike): Promise<void> {
    return Promise.resolve().then(() => context.resume());
  }

  /**
   * True once the context is running; false when it is still suspended after `waitMs` (no gesture
   * yet). The wait belongs to `line`: when the line is stopped first, nothing is left behind.
   */
  function whenRunning(context: AudioContextLike, waitMs: number, line: Line): Promise<boolean> {
    if (context.state === 'running') return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const settle = (): void => {
        env.clearTimeout(timer);
        resolve(context.state === 'running');
      };
      const timer = env.setTimeout(settle, waitMs);
      line.cleanup = () => { env.clearTimeout(timer); };
      resume(context).then(settle, settle);
    });
  }

  const store = createVoiceStore({
    ai: deps.ai,
    timers: env,
    decodeEncoded: async (data) => {
      const context = audio();
      if (!context) return null;
      // decodeAudioData detaches the buffer it is given; the chunk stays intact with a copy.
      return fromAudioBuffer(await context.decodeAudioData(data.slice(0)));
    },
  });

  /**
   * One cloud voice line was heard: the Hybrid meter counts it under `voice`, apart from cloud
   * inference. Browser-voice lines and prefetched lines nobody heard are never recorded.
   */
  function recordVoiceLine(line: Line): void {
    if (!deps.meter) return;
    try {
      deps.meter.record({
        t: sessionTime(),
        task: 'speak',
        source: 'cloud',
        latencyMs: Math.max(0, Math.round(env.now() - line.askedAt)),
        ok: true,
      });
    } catch (err) {
      // Telemetry must never cost the candidate the interviewer's voice.
      console.warn('[speech] could not record the voice line', err);
    }
  }

  function sessionTime(): number {
    try {
      const t = deps.sessionClock?.() ?? 0;
      return Number.isFinite(t) ? t : 0;
    } catch {
      return 0;
    }
  }

  function isOnline(): boolean {
    try {
      return deps.online();
    } catch {
      return true;
    }
  }

  const prefetcher = createPrefetcher({
    store,
    allowed: () => !muted && mode === 'cloud' && !audioMissing && isOnline(),
    busy: () => state === 'loading',
  });

  const deviceVoices = createDeviceVoiceProbe(() => env.synth(), env);

  // Chrome loads its voice list in the background and answers [] until asked once.
  try {
    env.synth()?.getVoices();
  } catch {
    // The voice is looked up again for every line.
  }

  function finish(line: Line, interrupted: boolean, keepState = false): void {
    if (line.done) return;
    line.done = true;
    if (interrupted) {
      try { line.halt(); } catch (err) { console.warn('[speech] stopping the voice failed', err); }
    }
    line.cleanup();
    if (current === line) {
      current = null;
      if (!keepState) setState('idle');
    }
    line.resolve({ voice: line.spoke, interrupted });
  }

  function startBrowser(line: Line, text: string, rate: number, localOnly = false, deviceOnly = false): void {
    if (line.done) return;
    let synth: SynthLike | null = null;
    try {
      synth = env.synth();
    } catch {
      synth = null;
    }
    if (!synth) {
      // No voice at all in this browser: the caption is all there is.
      finish(line, false);
      return;
    }
    // A localOnly line must not reach a speech service: Chrome's network voices send the text to
    // one, so such a line picks a voice on this device first, as offline (private mode, rule 8).
    const playback = speakWithBrowser(synth, text, rate, isOnline() && !localOnly, env, {
      started: () => {
        if (line.done) return;
        // A line the cloud voice began stays a cloud line; the browser voice only finishes it.
        if (line.spoke === 'none') line.spoke = 'browser';
        setState('speaking');
      },
      ended: () => { finish(line, false); },
    }, deviceOnly);
    line.halt = () => { playback.stop(); };
    // A state listener may have stopped the line before `halt` existed.
    if (line.done) playback.stop();
  }

  function startCloud(line: Line, text: string, rate: number): void {
    const context = audio();
    if (!context) {
      startBrowser(line, text, rate);
      return;
    }
    const job = store.get(text);
    const deadline = env.now() + FIRST_AUDIO_MS;
    let decided = false;
    let unsubscribe: () => void = noop;
    const stopWaiting = (): void => {
      env.clearTimeout(timer);
      unsubscribe();
    };

    const fallBack = (): void => {
      if (decided || line.done) return;
      decided = true;
      stopWaiting();
      startBrowser(line, text, rate);
    };

    const streamOver = (error: unknown): void => {
      if (!(error instanceof AiAbortedError)) {
        fallBack();
        return;
      }
      // The request was cancelled on purpose, which is a stop, not a failing cloud voice: the
      // line ends here and the browser voice does not take it over.
      if (decided || line.done) return;
      decided = true;
      finish(line, true);
    };

    const play = (): void => {
      if (decided || line.done) return;
      decided = true;
      stopWaiting();
      void whenRunning(context, Math.max(RESUME_WAIT_MS, deadline - env.now()), line).then((running) => {
        if (line.done) return;
        if (!running) {
          // No user gesture has unlocked audio yet; the browser voice may still be allowed.
          startBrowser(line, text, rate);
          return;
        }
        // Set before playing: `ended` can fire inside playVoice and hand the line (and its halt)
        // to the browser voice.
        let playback: CloudPlayback | null = null;
        line.halt = () => { playback?.stop(); };
        playback = playVoice(context, job, rate, env, {
          started: () => {
            if (line.done) return;
            line.spoke = 'cloud';
            recordVoiceLine(line);
            // A meter subscriber may have stopped the line, or spoken the next one.
            if (!line.done) setState('speaking');
          },
          ended: (played, detail) => {
            if (!played) {
              startBrowser(line, text, rate);
              return;
            }
            // The cloud voice stopped in the middle (the stream failed or went silent): the
            // browser voice says the rest, from the sentence that was cut. A line is never left half said.
            // A request cancelled on purpose is a stop, not a failing voice: nothing takes over.
            const cancelled = detail.error instanceof AiAbortedError;
            const rest = detail.complete || cancelled ? '' : restAfter(text, detail.heardSec);
            if (rest) startBrowser(line, rest, rate);
            else finish(line, false);
          },
        });
        // A state listener may have stopped the line while its first audio was being scheduled.
        if (line.done) playback.stop();
      }).catch((err: unknown) => {
        console.error('[speech] the cloud voice could not be played', err);
        finish(line, false);
      });
    };

    const timer = env.setTimeout(fallBack, FIRST_AUDIO_MS);
    line.cleanup = stopWaiting;

    if (job.parts.length > 0) play();
    else if (job.status !== 'loading') fallBack();
    else unsubscribe = job.subscribe({ part: play, end: streamOver });
  }

  /**
   * A device-only line (private mode). The voice list may not have loaded yet when the first line
   * comes: then it waits for the list (bounded), so a device voice is not missed and an online
   * voice is never used in its place.
   */
  function startDeviceOnly(line: Line, text: string, rate: number): void {
    if (deviceVoices.now() === true) {
      startBrowser(line, text, rate, true, true);
      return;
    }
    void deviceVoices.check().then((has) => {
      if (line.done) return;
      if (has) startBrowser(line, text, rate, true, true);
      else finish(line, false);
    });
  }

  function speak(text: string, opts: SpeakOpts = {}): Promise<SpokenInfo> {
    // The previous line is cut off; the state goes straight to this line's, without an idle blip.
    if (current) finish(current, true, true);
    const clean = cleanLine(text);
    const deviceOnly = opts.deviceOnly === true;
    // No voice on this device: the line stays text, at once, with no audio and no network.
    if (muted || !clean || (deviceOnly && deviceVoices.now() === false)) {
      setState('idle');
      return Promise.resolve({ voice: 'none', interrupted: false });
    }
    const requested = opts.rate ?? 1;
    const rate = Number.isFinite(requested) ? Math.min(MAX_RATE, Math.max(MIN_RATE, requested)) : 1;

    return new Promise<SpokenInfo>((resolve) => {
      const line: Line = { spoke: 'none', askedAt: env.now(), done: false, halt: noop, cleanup: noop, resolve };
      current = line;
      setState('loading');
      // A state listener may already have stopped the speaker again.
      if (line.done) return;
      try {
        // A line that is already in the cache needs no network: it keeps its voice offline too.
        if (deviceOnly) startDeviceOnly(line, clean, rate);
        else if (mode === 'cloud' && !opts.localOnly && (isOnline() || store.has(clean))) startCloud(line, clean, rate);
        else startBrowser(line, clean, rate, opts.localOnly === true);
      } catch (err) {
        // speak() never rejects: a voice that fails leaves the caption, which is always shown.
        console.error('[speech] could not speak the line', err);
        finish(line, false);
      }
    });
  }

  function stop(): void {
    if (current) finish(current, true);
  }

  return {
    get state() { return state; },
    speak,
    stop,
    setMuted(value) {
      muted = value;
      if (muted) stop();
      // Drops the lines still waiting to be prefetched: nobody is going to hear them.
      prefetcher.pump();
    },
    setVoice(next) {
      mode = next;
      prefetcher.pump();
    },
    deviceVoice: () => deviceVoices.check(),
    prefetch(texts) {
      // Best effort all the way: a bad list must never break the caller's start.
      try {
        prefetcher.add(texts.filter((text) => typeof text === 'string').map(cleanLine));
      } catch (err) {
        console.warn('[speech] could not prefetch the voice', err);
      }
    },
    on: (_event, cb) => emitter.on('state', cb),
  };
}
