// Stand-ins for getUserMedia, the microphone track, the AudioContext and the capture worklet's
// port. Audio only "arrives" when a test feeds it, at the FakeClock's current time.

import type { CaptureContextLike, CaptureDeps, WorkletNodeLike } from '../capture/capture';
import type { WorkletChunk } from '../capture/worklet';
import type { FakeClock } from './fakeClock';

export class FakeTrack {
  readyState: 'live' | 'ended' = 'live';
  readonly kind = 'audio';
  stopCalls = 0;
  private readonly ended = new Set<() => void>();

  stop(): void {
    this.stopCalls += 1;
    this.readyState = 'ended';
  }

  addEventListener(type: string, cb: () => void): void { if (type === 'ended') this.ended.add(cb); }
  removeEventListener(type: string, cb: () => void): void { if (type === 'ended') this.ended.delete(cb); }

  /** The device went away (unplugged). */
  fireEnded(): void {
    this.readyState = 'ended';
    for (const cb of [...this.ended]) cb();
  }
}

class FakeNode {
  connected: unknown[] = [];
  disconnected = false;
  readonly gain = { value: 1 };
  connect(dest: never): unknown { this.connected.push(dest); return dest; }
  disconnect(): void { this.disconnected = true; }
}

export class FakeWorkletNode extends FakeNode implements WorkletNodeLike {
  readonly port: { onmessage: ((ev: MessageEvent<WorkletChunk>) => void) | null } = { onmessage: null };
}

export class FakeCaptureContext implements CaptureContextLike {
  state: 'suspended' | 'running' | 'closed';
  resumeCalls = 0;
  closeCalls = 0;
  addModuleUrls: string[] = [];
  /** Audio frames delivered so far (the context's sample clock). */
  frame = 0;
  node: FakeWorkletNode | null = null;
  readonly destination = { name: 'destination' };

  constructor(
    private readonly clock: FakeClock,
    readonly sampleRate: number,
    startState: 'suspended' | 'running',
    private readonly addModuleResult: 'ok' | 'reject' | 'hang',
  ) {
    this.state = startState;
  }

  resume(): Promise<void> {
    this.resumeCalls += 1;
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closeCalls += 1;
    this.state = 'closed';
    return Promise.resolve();
  }

  readonly audioWorklet = {
    addModule: (url: string): Promise<void> => {
      this.addModuleUrls.push(url);
      if (this.addModuleResult === 'reject') return Promise.reject(new Error('AbortError: worklet failed to load'));
      if (this.addModuleResult === 'hang') return new Promise<void>(() => {});
      return Promise.resolve();
    },
  };

  createMediaStreamSource(): FakeNode { return new FakeNode(); }
  createGain(): FakeNode { return new FakeNode(); }

  getOutputTimestamp(): { contextTime: number; performanceTime: number } {
    return { contextTime: this.frame / this.sampleRate, performanceTime: this.clock.now() };
  }

  /** The worklet posts these samples as having ended right now. */
  deliver(samples: Float32Array): void {
    this.frame += samples.length;
    this.node?.port.onmessage?.({ data: { samples, endFrame: this.frame } } as MessageEvent<WorkletChunk>);
  }
}

export interface FakeMicOptions {
  /** What getUserMedia does. */
  gum?: 'grant' | 'deny' | 'fail' | 'hang' | 'none';
  sampleRate?: number;
  contextState?: 'suspended' | 'running';
  addModule?: 'ok' | 'reject' | 'hang';
  noWebAudio?: boolean;
}

/** The browser's microphone for one test: getUserMedia, the track it gives, and the capture context. */
export class FakeMic {
  readonly gumCalls: MediaStreamConstraints[] = [];
  readonly tracks: FakeTrack[] = [];
  readonly contexts: FakeCaptureContext[] = [];
  /** Everything the click did, in order: 'getUserMedia', 'context', 'resume'. */
  readonly log: string[] = [];
  private resolveHang: ((stream: MediaStream) => void) | null = null;

  constructor(private readonly clock: FakeClock, private readonly opts: FakeMicOptions = {}) {}

  get track(): FakeTrack {
    const t = this.tracks.at(-1);
    if (!t) throw new Error('no track was given');
    return t;
  }

  get ctx(): FakeCaptureContext {
    const c = this.contexts.at(-1);
    if (!c) throw new Error('no context was created');
    return c;
  }

  private stream(): MediaStream {
    const track = new FakeTrack();
    this.tracks.push(track);
    return { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
  }

  /** A hanging prompt is answered now. */
  grant(): void {
    this.resolveHang?.(this.stream());
    this.resolveHang = null;
  }

  deps(): CaptureDeps {
    const gum = this.opts.gum ?? 'grant';
    return {
      getUserMedia: gum === 'none' ? null : (constraints) => {
        this.gumCalls.push(constraints);
        this.log.push('getUserMedia');
        if (gum === 'deny') return Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
        if (gum === 'fail') return Promise.reject(Object.assign(new Error('Requested device not found'), { name: 'NotFoundError' }));
        if (gum === 'hang') return new Promise<MediaStream>((resolve) => { this.resolveHang = resolve; });
        return Promise.resolve(this.stream());
      },
      createContext: this.opts.noWebAudio ? null : () => {
        this.log.push('context');
        const ctx = new FakeCaptureContext(this.clock, this.opts.sampleRate ?? 48_000, this.opts.contextState ?? 'running', this.opts.addModule ?? 'ok');
        const resume = ctx.resume.bind(ctx);
        ctx.resume = () => { this.log.push('resume'); return resume(); };
        this.contexts.push(ctx);
        return ctx;
      },
      createWorkletNode: (ctx) => {
        const node = new FakeWorkletNode();
        (ctx as FakeCaptureContext).node = node;
        return node;
      },
      workletUrl: () => 'blob:capture-worklet',
    };
  }

  /**
   * `ms` of audio at the context's rate, delivered in ~21 ms chunks while the clock moves with it.
   * `level` is the sine amplitude (0 = digital silence); `noise` adds deterministic noise.
   */
  feed(ms: number, level: number, noise = 0): void {
    const ctx = this.ctx;
    const rate = ctx.sampleRate;
    const chunk = 1024;
    let remaining = Math.round((ms * rate) / 1000);
    while (remaining > 0) {
      const n = Math.min(chunk, remaining);
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const f = ctx.frame + i;
        samples[i] = level * Math.sin((2 * Math.PI * 220 * f) / rate) + noise * pseudoNoise(f);
      }
      this.clock.advance((n * 1000) / rate);
      ctx.deliver(samples);
      remaining -= n;
    }
  }
}

/** Deterministic noise in -1..1. */
export function pseudoNoise(i: number): number {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}
