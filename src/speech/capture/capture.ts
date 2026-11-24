// The app-owned microphone: one getUserMedia track per interview, copied by an AudioWorklet into a
// 16 kHz ring buffer (clips for on-device hearing) and an energy VAD (lastVoiceAt). The track itself
// is handed to the recogniser by the caller.
//
// open() must be called synchronously inside the user's click: its first statement is the
// getUserMedia call and it creates and resumes the AudioContext before anything is awaited
// (measured: a context starts 'suspended' on an origin without microphone permission).

import type { Timers } from '../env';
import { withTimeout } from '../env';
import { Resampler } from './resample';
import { PcmRing, RATE } from './ring';
import { EnergyVad } from './vad';
import type { VadConfig } from './vad';
import { wavBlob } from './wav';
import { WORKLET_NAME, workletUrl as defaultWorkletUrl } from './worklet';
import type { WorkletChunk } from './worklet';

export const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
};

interface AudioNodeLike {
  connect(destination: never): unknown;
  disconnect(): void;
}

export interface WorkletNodeLike extends AudioNodeLike {
  port: { onmessage: ((ev: MessageEvent<WorkletChunk>) => void) | null };
}

/** The part of AudioContext the capture uses. */
export interface CaptureContextLike {
  readonly state: string;
  readonly sampleRate: number;
  resume(): Promise<void>;
  close(): Promise<void>;
  audioWorklet: { addModule(url: string): Promise<void> };
  createMediaStreamSource(stream: MediaStream): AudioNodeLike;
  createGain(): AudioNodeLike & { gain: { value: number } };
  readonly destination: unknown;
  getOutputTimestamp?(): { contextTime?: number; performanceTime?: number };
  /** Seconds from the render clock to the speakers (Bluetooth: hundreds of ms). */
  readonly outputLatency?: number;
}

/**
 * When the last frame of a chunk was captured, on the performance.now() clock. One source only:
 * the context's output timestamp maps the render clock, which runs ahead of what is heard by the
 * output latency, so that latency is taken off; the result is clamped to the arrival time (a frame
 * cannot end after it arrived). Without a usable timestamp it is the arrival time throughout.
 */
export function chunkEndTime(c: CaptureContextLike, endFrame: number, now: number): number {
  const ts = c.getOutputTimestamp?.();
  if (!ts || typeof ts.contextTime !== 'number' || typeof ts.performanceTime !== 'number' || ts.performanceTime <= 0) {
    return now;
  }
  const latency = typeof c.outputLatency === 'number' && Number.isFinite(c.outputLatency) ? c.outputLatency : 0;
  const at = ts.performanceTime + (endFrame / c.sampleRate - ts.contextTime - latency) * 1000;
  return Math.min(at, now);
}

export interface CaptureDeps {
  /** null when the page cannot reach the microphone at all (no mediaDevices). */
  getUserMedia: ((constraints: MediaStreamConstraints) => Promise<MediaStream>) | null;
  /** null when there is no Web Audio. */
  createContext: (() => CaptureContextLike) | null;
  createWorkletNode: (ctx: CaptureContextLike, name: string) => WorkletNodeLike;
  workletUrl: () => string;
}

export function browserCaptureDeps(): CaptureDeps {
  const g = globalThis as {
    navigator?: { mediaDevices?: MediaDevices };
    AudioContext?: typeof AudioContext;
    AudioWorkletNode?: typeof AudioWorkletNode;
  };
  const devices = g.navigator?.mediaDevices;
  const Ctx = g.AudioContext;
  const Node = g.AudioWorkletNode;
  return {
    getUserMedia: devices && typeof devices.getUserMedia === 'function'
      ? (constraints) => devices.getUserMedia(constraints)
      : null,
    // The device's own rate: a MediaStreamSource into a context at another rate is not supported
    // everywhere, so the Resampler converts to 16 kHz on the main thread instead.
    // SDK boundary: the DOM AudioContext is wider than CaptureContextLike's structural subset.
    createContext: Ctx ? () => new Ctx() as unknown as CaptureContextLike : null,
    createWorkletNode: (ctx, name) => {
      if (!Node) throw new Error('no AudioWorkletNode');
      return new Node(ctx as unknown as BaseAudioContext, name, { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 }) as unknown as WorkletNodeLike;
    },
    workletUrl: defaultWorkletUrl,
  };
}

export type OpenOutcome =
  | { kind: 'track'; track: MediaStreamTrack }
  | { kind: 'denied' }
  | { kind: 'failed'; reason: string };

export type CaptureStatus = 'off' | 'opening' | 'live' | 'failed';

export interface AudioCapture {
  /** Call synchronously in the click. Resolves when getUserMedia has answered; the worklet follows. */
  open(): Promise<OpenOutcome>;
  close(): void;
  readonly status: CaptureStatus;
  /** Plain-English reason when status is 'failed'. */
  readonly reason: string | null;
  /** The live microphone track, while open. */
  readonly track: MediaStreamTrack | null;
  lastVoiceAt(): number;
  clip(from: number, to: number): Promise<Blob | null>;
  /** See EnergyVad.setGate. */
  setGate(gated: boolean): void;
}

export interface CaptureHandlers {
  voice(active: boolean): void;
  status(status: CaptureStatus, reason: string | null): void;
}

const ADD_MODULE_TIMEOUT_MS = 3000;
/** No audio this long after the worklet was connected: the context never ran. */
const FIRST_CHUNK_MS = 2500;
/** clip() waits this long at most for audio up to `to` that is still on its way from the worklet. */
const CLIP_WAIT_MS = 150;

export const CAPTURE_REASONS = {
  noMediaDevices: 'This browser does not give the page direct microphone access, so the recogniser uses its own.',
  noWebAudio: 'This browser has no Web Audio, so only the recogniser listens.',
  noTrack: 'The microphone gave no audio track, so the recogniser uses its own.',
  micFailed: 'The microphone could not be opened directly, so the recogniser uses its own.',
  workletFailed: 'The audio recorder could not start, so only the recogniser listens.',
  noAudio: 'No audio reached the recorder, so only the recogniser listens.',
  ended: 'The microphone stopped (unplugged or switched), so the recogniser uses its own.',
} as const;

function isDenial(err: unknown): boolean {
  const name = (err as { name?: unknown } | null)?.name;
  return name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError';
}

export function createAudioCapture(
  deps: CaptureDeps,
  timers: Timers,
  handlers: CaptureHandlers,
  vadConfig: Partial<VadConfig> = {},
): AudioCapture {
  let status: CaptureStatus = 'off';
  let reason: string | null = null;
  let gen = 0;
  let stream: MediaStream | null = null;
  let track: MediaStreamTrack | null = null;
  let ctx: CaptureContextLike | null = null;
  let nodes: AudioNodeLike[] = [];
  let ring = new PcmRing();
  let vad = new EnergyVad((active) => { handlers.voice(active); }, vadConfig);
  let gated = false;
  let resampler: Resampler | null = null;
  let firstChunkTimer: unknown = null;
  let waiters: (() => void)[] = [];

  function setStatus(next: CaptureStatus, why: string | null): void {
    if (next === status && why === reason) return;
    status = next;
    reason = why;
    handlers.status(next, why);
  }

  function teardownAudio(): void {
    if (firstChunkTimer !== null) { timers.clearTimeout(firstChunkTimer); firstChunkTimer = null; }
    for (const node of nodes) {
      try { node.disconnect(); } catch { /* already gone */ }
    }
    nodes = [];
    resampler = null;
    const old = ctx;
    ctx = null;
    if (old) void old.close().catch(() => {});
    const wake = waiters;
    waiters = [];
    for (const w of wake) w();
  }

  function fail(why: string): void {
    teardownAudio();
    setStatus('failed', why);
  }

  function onTrackEnded(): void {
    if (status === 'off') return;
    track = null;
    fail(CAPTURE_REASONS.ended);
  }

  function onChunk(chunk: WorkletChunk, myGen: number): void {
    if (myGen !== gen || !ctx || !resampler) return;
    if (!(chunk.samples instanceof Float32Array)) return;
    if (firstChunkTimer !== null) { timers.clearTimeout(firstChunkTimer); firstChunkTimer = null; }
    const endAt = chunkEndTime(ctx, chunk.endFrame, timers.now());
    const samples = resampler.push(chunk.samples);
    if (samples.length > 0) {
      ring.write(samples, endAt);
      vad.push(samples, endAt);
    }
    if (status !== 'live') setStatus('live', null);
    const wake = waiters;
    waiters = [];
    for (const w of wake) w();
  }

  async function startRecorder(c: CaptureContextLike, s: MediaStream, myGen: number): Promise<void> {
    await withTimeout(c.audioWorklet.addModule(deps.workletUrl()), ADD_MODULE_TIMEOUT_MS, timers, 'addModule timed out');
    if (myGen !== gen) return;
    const node = deps.createWorkletNode(c, WORKLET_NAME);
    const source = c.createMediaStreamSource(s);
    const mute = c.createGain();
    // The worklet must be pulled by the destination to run; the gain keeps the room out of the speakers.
    mute.gain.value = 0;
    source.connect(node as never);
    node.connect(mute as never);
    mute.connect(c.destination as never);
    nodes = [source, node, mute];
    resampler = new Resampler(c.sampleRate);
    node.port.onmessage = (ev) => { onChunk(ev.data, myGen); };
    firstChunkTimer = timers.setTimeout(() => {
      firstChunkTimer = null;
      if (myGen === gen && status !== 'live') fail(CAPTURE_REASONS.noAudio);
    }, FIRST_CHUNK_MS);
  }

  function open(): Promise<OpenOutcome> {
    // First statement, before anything is awaited: Chrome ties the prompt to the click.
    let media: Promise<MediaStream>;
    try {
      media = deps.getUserMedia ? deps.getUserMedia(MIC_CONSTRAINTS) : Promise.reject(new Error('no mediaDevices'));
    } catch (err) {
      media = Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
    const noMediaDevices = !deps.getUserMedia;
    const myGen = ++gen;
    ring = new PcmRing();
    vad = new EnergyVad((active) => { handlers.voice(active); }, vadConfig);
    vad.setGate(gated);
    // Same click: create and resume the context, or it may stay suspended for good.
    let ctxError = false;
    try {
      ctx = deps.createContext ? deps.createContext() : null;
      if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => {});
    } catch (err) {
      console.warn('[speech] AudioContext could not be created', err);
      ctx = null;
      ctxError = true;
    }
    if (!deps.createContext) ctxError = true;
    setStatus('opening', null);

    return media.then(
      (s): OpenOutcome => {
        if (myGen !== gen) {
          for (const t of s.getTracks()) t.stop();
          return { kind: 'failed', reason: 'stopped' };
        }
        stream = s;
        const t = s.getAudioTracks()[0] ?? null;
        if (!t) {
          fail(CAPTURE_REASONS.noTrack);
          return { kind: 'failed', reason: CAPTURE_REASONS.noTrack };
        }
        track = t;
        t.addEventListener('ended', onTrackEnded);
        const c = ctx;
        if (!c || ctxError) {
          fail(CAPTURE_REASONS.noWebAudio);
        } else {
          startRecorder(c, s, myGen).catch((err: unknown) => {
            if (myGen !== gen) return;
            console.warn('[speech] audio worklet failed', err);
            fail(CAPTURE_REASONS.workletFailed);
          });
        }
        return { kind: 'track', track: t };
      },
      (err: unknown): OpenOutcome => {
        if (myGen !== gen) return { kind: 'failed', reason: 'stopped' };
        teardownAudio();
        if (isDenial(err)) {
          setStatus('failed', null);
          return { kind: 'denied' };
        }
        if (!noMediaDevices) console.warn('[speech] getUserMedia failed', err);
        const why = noMediaDevices ? CAPTURE_REASONS.noMediaDevices : CAPTURE_REASONS.micFailed;
        setStatus('failed', why);
        return { kind: 'failed', reason: why };
      },
    );
  }

  function close(): void {
    gen += 1;
    teardownAudio();
    if (track) track.removeEventListener('ended', onTrackEnded);
    if (stream) for (const t of stream.getTracks()) t.stop();
    stream = null;
    track = null;
    setStatus('off', null);
  }

  async function clip(from: number, to: number): Promise<Blob | null> {
    if (status !== 'live') return null;
    const latest = ring.latestAt;
    if (latest !== null && latest < to) {
      // The last few ms are still on their way from the audio thread.
      await new Promise<void>((resolve) => {
        const timer = timers.setTimeout(done, Math.min(CLIP_WAIT_MS, to - latest + 30));
        function done(): void {
          timers.clearTimeout(timer);
          waiters = waiters.filter((w) => w !== check);
          resolve();
        }
        function check(): void {
          const at = ring.latestAt;
          if (status !== 'live' || at === null || at >= to) done();
          else waiters.push(check);
        }
        waiters.push(check);
      });
    }
    if (status !== 'live') return null;
    const range = ring.range(from, to);
    return range ? wavBlob(ring.read(range), RATE) : null;
  }

  return {
    open,
    close,
    get status() { return status; },
    get reason() { return reason; },
    get track() { return track; },
    lastVoiceAt: () => vad.lastVoiceAt,
    clip,
    setGate: (g) => {
      gated = g;
      vad.setGate(g);
    },
  };
}
