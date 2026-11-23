// The interviewer's voice. The natural cloud voice (Gemini TTS, streamed) is tried first; when it
// is not there in time the same line is spoken by the browser's own voice, so the interviewer
// always answers promptly, online or not.

import type { CreateSpeaker, SpeakOpts, Speaker, SpeakerState, SpokenInfo } from '@/contracts';
import { Emitter } from '@/shared/emitter';
import { browserSynth, speakWithBrowser } from './browserVoice';
import type { SynthLike } from './browserVoice';
import { fromAudioBuffer, playVoice } from './cloudPlayer';
import type { AudioContextLike, CloudPlayback } from './cloudPlayer';
import { noop, realTimers } from './env';
import type { Timers } from './env';
import { createVoiceStore } from './voiceStore';

export interface TtsEnv extends Timers {
  /** Creates the AudioContext. null when this browser has no Web Audio. */
  audioContext: () => AudioContextLike | null;
  /** The browser voice. null when this browser has no speechSynthesis. */
  synth: () => SynthLike | null;
}

type SpeakerDeps = Parameters<CreateSpeaker>[0];

/** The cloud voice has this long to produce its first audio before the browser voice takes the line. */
export const FIRST_AUDIO_MS = 1500;
/** How long a suspended AudioContext gets to resume before the line goes to the browser voice. */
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
  let current: Line | null = null;

  function setState(next: SpeakerState): void {
    if (next === state) return;
    state = next;
    emitter.emit('state', next);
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
    }
    // Asked on every line: a context created before the first gesture starts suspended.
    if (ctx && ctx.state !== 'running') void resume(ctx).catch(noop);
    return ctx;
  }

  /** resume() as a promise that also carries a synchronous throw. */
  function resume(context: AudioContextLike): Promise<void> {
    return Promise.resolve().then(() => context.resume());
  }

  /** True once the context is running; false when it stays suspended (no gesture yet). */
  function whenRunning(context: AudioContextLike): Promise<boolean> {
    if (context.state === 'running') return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const timer = env.setTimeout(() => { resolve(context.state === 'running'); }, RESUME_WAIT_MS);
      const settle = (): void => {
        env.clearTimeout(timer);
        resolve(context.state === 'running');
      };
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

  function isOnline(): boolean {
    try {
      return deps.online();
    } catch {
      return true;
    }
  }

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

  function startBrowser(line: Line, text: string, rate: number): void {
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
    const playback = speakWithBrowser(synth, text, rate, isOnline(), env, {
      started: () => {
        if (line.done) return;
        line.spoke = 'browser';
        setState('speaking');
      },
      ended: () => { finish(line, false); },
    });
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

    const play = (): void => {
      if (decided || line.done) return;
      decided = true;
      stopWaiting();
      void whenRunning(context).then((running) => {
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
            setState('speaking');
          },
          ended: (played) => {
            if (played) finish(line, false);
            else startBrowser(line, text, rate);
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
    else unsubscribe = job.subscribe({ part: play, end: fallBack });
  }

  function speak(text: string, opts: SpeakOpts = {}): Promise<SpokenInfo> {
    // The previous line is cut off; the state goes straight to this line's, without an idle blip.
    if (current) finish(current, true, true);
    // Line breaks are kept: they are sentence ends for the browser voice.
    const clean = text.split(/[\r\n]+/).map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
    if (muted || !clean) {
      setState('idle');
      return Promise.resolve({ voice: 'none', interrupted: false });
    }
    const requested = opts.rate ?? 1;
    const rate = Number.isFinite(requested) ? Math.min(MAX_RATE, Math.max(MIN_RATE, requested)) : 1;

    return new Promise<SpokenInfo>((resolve) => {
      const line: Line = { spoke: 'none', done: false, halt: noop, cleanup: noop, resolve };
      current = line;
      setState('loading');
      // A state listener may already have stopped the speaker again.
      if (line.done) return;
      try {
        if (mode === 'cloud' && !opts.localOnly && isOnline()) startCloud(line, clean, rate);
        else startBrowser(line, clean, rate);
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
    },
    setVoice(next) {
      mode = next;
    },
    on: (_event, cb) => emitter.on('state', cb),
  };
}
