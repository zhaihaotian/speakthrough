// The interviewer's voice: Gemini TTS, streamed and played through Web Audio. It is the only
// voice. A line it cannot speak (voiceStore already retried the request once) ends as `failed`:
// the caption stands and the session says the voice failed.

import { AiAbortedError } from '@/contracts';
import type { CreateSpeaker, SpeakOpts, Speaker, SpeakerState, SpokenInfo } from '@/contracts';
import { Emitter } from '@/shared/emitter';
import { fromAudioBuffer, playVoice } from './cloudPlayer';
import type { AudioContextLike, CloudPlayback } from './cloudPlayer';
import { noop, realTimers } from './env';
import type { Timers } from './env';
import { createPrefetcher } from './voicePrefetch';
import { createVoiceStore } from './voiceStore';

export interface TtsEnv extends Timers {
  /** Creates the AudioContext. null when this browser has no Web Audio. */
  audioContext: () => AudioContextLike | null;
}

type SpeakerDeps = Parameters<CreateSpeaker>[0];

/**
 * How long a suspended AudioContext gets to start running once a line's audio is ready. A context
 * created in the click needs a moment to open the audio device (long with a Bluetooth headset);
 * one still suspended after this has no user gesture behind it, and the line fails.
 */
export const RESUME_WAIT_MS = 1500;
const MIN_RATE = 0.5;
const MAX_RATE = 2;

function createAudioContext(): AudioContextLike | null {
  const g = globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  return Ctor ? new Ctor({ latencyHint: 'interactive' }) : null;
}

/** A line as it is spoken and cached: runs of spaces collapsed, blank lines dropped. */
function cleanLine(text: string): string {
  return text.split(/[\r\n]+/).map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

interface Line {
  /** What has actually been heard of this line so far. */
  spoke: SpokenInfo['voice'];
  /** env.now() when speak() was called: the start of its time to first audio. */
  askedAt: number;
  done: boolean;
  failed: boolean;
  /** Silence whatever is playing; run only when the line is cut off. */
  halt: () => void;
  /** Timers and subscriptions of the line; run whenever it ends. */
  cleanup: () => void;
  resolve: (info: SpokenInfo) => void;
}

export function createSpeakerWith(deps: SpeakerDeps, overrides: Partial<TtsEnv> = {}): Speaker {
  const env: TtsEnv = { ...realTimers, audioContext: createAudioContext, ...overrides };
  const emitter = new Emitter<{ state: (state: SpeakerState) => void }>();

  let state: SpeakerState = 'idle';
  let ctx: AudioContextLike | null = null;
  let current: Line | null = null;

  function setState(next: SpeakerState): void {
    if (next === state) return;
    state = next;
    emitter.emit('state', next);
    // Prefetching stands back while a line waits for its audio; it may go on now.
    if (state !== 'loading') prefetcher.pump();
  }

  /** The shared AudioContext: created on first use, and asked to run every time. */
  function audio(): AudioContextLike | null {
    if (!ctx || ctx.state === 'closed') {
      try {
        ctx = env.audioContext();
      } catch (err) {
        console.warn('[speech] Web Audio is not usable', err);
        ctx = null;
      }
    }
    if (ctx && ctx.state !== 'running') void resume(ctx).catch(noop);
    return ctx;
  }

  /** resume(), called at once (inside the click that unlocks audio), as a promise that also carries a throw. */
  function resume(context: AudioContextLike): Promise<void> {
    try {
      return context.resume();
    } catch (err) {
      return Promise.reject(err);
    }
  }

  /** True once the context is running; false when it is still suspended after RESUME_WAIT_MS. */
  function whenRunning(context: AudioContextLike, line: Line): Promise<boolean> {
    if (context.state === 'running') return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const settle = (): void => {
        env.clearTimeout(timer);
        resolve(context.state === 'running');
      };
      const timer = env.setTimeout(settle, RESUME_WAIT_MS);
      // The wait belongs to the line: stopped first, it leaves nothing behind.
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

  /** One line was heard: the Hybrid meter counts it under `voice`. Prefetched lines nobody heard are not. */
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

  const prefetcher = createPrefetcher({ store, busy: () => state === 'loading' });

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
    line.resolve({ voice: line.spoke, interrupted, ...(line.failed ? { failed: true } : {}) });
  }

  function fail(line: Line, why: string, error?: unknown): void {
    if (line.done) return;
    console.warn(`[speech] the interviewer's voice failed: ${why}`, error ?? '');
    line.failed = true;
    finish(line, false);
  }

  function play(line: Line, context: AudioContextLike, job: ReturnType<typeof store.get>, rate: number): void {
    void whenRunning(context, line).then((running) => {
      if (line.done) return;
      if (!running) {
        fail(line, 'audio is still suspended (no click has started it)');
        return;
      }
      // Set before playing: `ended` can fire inside playVoice.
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
          // A request cancelled on purpose is a stop, not a failing voice.
          if (detail.error instanceof AiAbortedError) finish(line, true);
          else if (!played) fail(line, 'no audio could be played', detail.error);
          else if (!detail.complete) fail(line, 'the stream broke off in the middle of the line', detail.error);
          else finish(line, false);
        },
      });
      // A state listener may have stopped the line while its first audio was being scheduled.
      if (line.done) playback.stop();
    }).catch((err: unknown) => {
      fail(line, 'the audio could not be played', err);
    });
  }

  function start(line: Line, text: string, rate: number): void {
    const context = audio();
    if (!context) {
      fail(line, 'this browser has no Web Audio');
      return;
    }
    const job = store.get(text);
    if (job.parts.length > 0) {
      play(line, context, job, rate);
      return;
    }
    if (job.status === 'failed') {
      fail(line, 'the voice request failed');
      return;
    }
    let unsubscribe: () => void = noop;
    line.cleanup = () => { unsubscribe(); };
    unsubscribe = job.subscribe({
      part: () => {
        unsubscribe();
        play(line, context, job, rate);
      },
      end: (error) => {
        if (error instanceof AiAbortedError) finish(line, true);
        else fail(line, 'the voice request failed', error);
      },
    });
  }

  function speak(text: string, opts: SpeakOpts = {}): Promise<SpokenInfo> {
    // The previous line is cut off; the state goes straight to this line's, without an idle blip.
    if (current) finish(current, true, true);
    const clean = cleanLine(text);
    if (!clean) {
      setState('idle');
      return Promise.resolve({ voice: 'none', interrupted: false });
    }
    const requested = opts.rate ?? 1;
    const rate = Number.isFinite(requested) ? Math.min(MAX_RATE, Math.max(MIN_RATE, requested)) : 1;

    return new Promise<SpokenInfo>((resolve) => {
      const line: Line = {
        spoke: 'none', askedAt: env.now(), done: false, failed: false, halt: noop, cleanup: noop, resolve,
      };
      current = line;
      setState('loading');
      // A state listener may already have stopped the speaker again.
      if (line.done) return;
      try {
        start(line, clean, rate);
      } catch (err) {
        // speak() never rejects: the caller shows the failure next to the caption.
        fail(line, 'the line could not be started', err);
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
    unlock() {
      audio();
    },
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
