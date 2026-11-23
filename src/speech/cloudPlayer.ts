// Plays cloud voice audio through Web Audio. Chunks are scheduled back to back on the audio
// clock as they arrive, so the voice starts on the first chunk and has no gaps between chunks.

import type { Timers } from './env';
import { noop } from './env';
import { pcmFrames } from './pcm';
import type { PcmAudio } from './pcm';
import type { VoiceJob } from './voiceStore';

// The slice of Web Audio this module uses. A real AudioContext fits; tests pass a fake.
export interface AudioBufferLike {
  readonly duration: number;
  readonly numberOfChannels: number;
  readonly sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface AudioSourceLike {
  buffer: AudioBufferLike | null;
  readonly playbackRate: { value: number };
  onended: ((ev: Event) => unknown) | null;
  connect(destination: unknown): unknown;
  disconnect(): void;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface AudioContextLike {
  readonly state: string;
  readonly currentTime: number;
  /** Seconds between the audio clock and the loudspeaker (large on Bluetooth). */
  readonly outputLatency?: number;
  readonly destination: unknown;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): AudioSourceLike;
  resume(): Promise<void>;
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>;
}

/** Small lead so the first chunk does not start in the past of the audio clock. */
const LEAD_SEC = 0.02;
/** Playback should have ended by the scheduled time; past this margin the `ended` event was lost. */
const WATCHDOG_MARGIN_MS = 800;
/** Mid-line silence (everything played, stream still open) tolerated before the line is cut short. */
const UNDERRUN_MS = 2500;
/** Longest wait for the loudspeaker to catch up with the audio clock before the line counts as over. */
const MAX_TAIL_MS = 300;

export function toAudioBuffer(ctx: AudioContextLike, audio: PcmAudio): AudioBufferLike {
  const buffer = ctx.createBuffer(audio.channels.length, pcmFrames(audio), audio.sampleRate);
  audio.channels.forEach((samples, channel) => { buffer.getChannelData(channel).set(samples); });
  return buffer;
}

export function fromAudioBuffer(buffer: AudioBufferLike): PcmAudio {
  const channels: Float32Array[] = [];
  // Copied: the decoded line outlives the AudioBuffer in the cache.
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) channels.push(new Float32Array(buffer.getChannelData(ch)));
  return { sampleRate: buffer.sampleRate, channels };
}

export interface CloudPlayback {
  /** Silences the line at once. `ended` is not called. */
  stop(): void;
}

export interface CloudPlayHooks {
  /** The first audio has been handed to the audio clock. */
  started(): void;
  /** Playback is over by itself. `played` is false when not one chunk could be played. */
  ended(played: boolean): void;
}

export function playVoice(
  ctx: AudioContextLike,
  job: VoiceJob,
  rate: number,
  timers: Timers,
  hooks: CloudPlayHooks,
): CloudPlayback {
  const live = new Set<AudioSourceLike>();
  let nextTime = 0;
  let scheduled = 0;
  let streamOver = false;
  let finished = false;
  let watchdog: unknown = null;
  let tail: unknown = null;
  let unsubscribe: () => void = noop;

  function clearWatchdog(): void {
    if (watchdog === null) return;
    timers.clearTimeout(watchdog);
    watchdog = null;
  }

  function cleanup(): void {
    unsubscribe();
    clearWatchdog();
    for (const source of live) {
      source.onended = null;
      try { source.stop(); } catch { /* not started yet */ }
      try { source.disconnect(); } catch { /* already disconnected */ }
    }
    live.clear();
  }

  function finish(): void {
    if (finished) return;
    finished = true;
    cleanup();
    // The audio clock runs ahead of the loudspeaker. The line is over when it can no longer be
    // heard: the caller reopens the microphone at that moment.
    const latencyMs = (ctx.outputLatency ?? 0) * 1000;
    const tailMs = Number.isFinite(latencyMs) ? Math.min(MAX_TAIL_MS, Math.max(0, latencyMs)) : 0;
    if (scheduled === 0 || tailMs < 1) {
      hooks.ended(scheduled > 0);
      return;
    }
    tail = timers.setTimeout(() => {
      tail = null;
      hooks.ended(true);
    }, tailMs);
  }

  /** Arms the safety net for the two ways playback can hang: a lost `ended` event, a stalled stream. */
  function armWatchdog(): void {
    clearWatchdog();
    if (finished) return;
    const remainingMs = Math.max(0, nextTime - ctx.currentTime) * 1000;
    if (streamOver) watchdog = timers.setTimeout(finish, remainingMs + WATCHDOG_MARGIN_MS);
    else if (scheduled > 0) watchdog = timers.setTimeout(finish, remainingMs + UNDERRUN_MS);
  }

  function schedule(audio: PcmAudio): void {
    if (finished) return;
    let source: AudioSourceLike;
    let startAt: number;
    try {
      const buffer = toAudioBuffer(ctx, audio);
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      source.connect(ctx.destination);
      // Back to back on the audio clock; after an underrun, as soon as possible.
      startAt = Math.max(ctx.currentTime + LEAD_SEC, nextTime);
      source.start(startAt);
      nextTime = startAt + buffer.duration / rate;
    } catch (err) {
      console.warn('[speech] could not schedule a voice chunk', err);
      return;
    }
    live.add(source);
    source.onended = () => {
      source.onended = null;
      live.delete(source);
      try { source.disconnect(); } catch { /* already disconnected */ }
      if (streamOver && live.size === 0) finish();
    };
    scheduled += 1;
    armWatchdog();
    if (scheduled === 1) hooks.started();
  }

  function streamEnded(): void {
    streamOver = true;
    if (live.size === 0) finish();
    else armWatchdog();
  }

  for (const part of job.parts) schedule(part);
  if (job.status === 'loading') {
    unsubscribe = job.subscribe({ part: schedule, end: streamEnded });
  } else {
    streamEnded();
  }

  return {
    stop() {
      if (tail !== null) {
        timers.clearTimeout(tail);
        tail = null;
      }
      if (finished) return;
      finished = true;
      cleanup();
    },
  };
}
