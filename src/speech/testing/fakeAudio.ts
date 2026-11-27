// A stand-in for Web Audio, driven by the FakeClock: audio "plays" as the test moves time forward.

import type { AudioBufferLike, AudioContextLike, AudioSourceLike } from '../cloudPlayer';
import type { FakeClock } from './fakeClock';

export class FakeAudioBuffer implements AudioBufferLike {
  private readonly data: Float32Array[];

  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }

  get duration(): number { return this.length / this.sampleRate; }

  getChannelData(channel: number): Float32Array {
    const data = this.data[channel];
    if (!data) throw new RangeError(`no channel ${channel}`);
    return data;
  }
}

export class FakeSource implements AudioSourceLike {
  buffer: AudioBufferLike | null = null;
  readonly playbackRate = { value: 1 };
  onended: ((ev: Event) => unknown) | null = null;
  connected = false;
  /** Audio-clock time passed to start(). */
  startedAt: number | null = null;
  stopped = false;
  ended = false;
  private timer: unknown = null;

  constructor(private readonly ctx: FakeAudioContext) {}

  connect(): void { this.connected = true; }
  disconnect(): void { this.connected = false; }

  /** When this source falls silent, on the audio clock. */
  get endsAt(): number {
    return (this.startedAt ?? 0) + (this.buffer?.duration ?? 0) / this.playbackRate.value;
  }

  start(when = 0): void {
    if (this.startedAt !== null) throw new Error('InvalidStateError: source already started');
    this.startedAt = Math.max(when, this.ctx.currentTime);
    if (!this.ctx.fireEnded) return;
    this.timer = this.ctx.clock.setTimeout(() => {
      this.ended = true;
      this.onended?.({ type: 'ended' } as Event);
    }, (this.endsAt - this.ctx.currentTime) * 1000);
  }

  stop(): void {
    if (this.startedAt === null) throw new Error('InvalidStateError: source not started');
    this.stopped = true;
    if (this.timer !== null) this.ctx.clock.clearTimeout(this.timer);
  }
}

export class FakeAudioContext implements AudioContextLike {
  state: 'suspended' | 'running' | 'closed' = 'running';
  readonly destination = { name: 'destination' };
  readonly sources: FakeSource[] = [];
  resumeCalls = 0;
  /** What resume() does while suspended: start running, stay suspended forever, or reject. */
  resumeBehaviour: 'run' | 'hang' | 'reject' = 'run';
  /** With 'run': how long the context takes to start running after resume(). */
  resumeDelayMs = 0;
  /** False simulates Chrome losing the `ended` events. */
  fireEnded = true;
  decodeCalls: ArrayBuffer[] = [];
  /** What decodeAudioData returns; null makes it reject. */
  decoded: FakeAudioBuffer | null = null;
  outputLatency = 0;

  constructor(readonly clock: FakeClock) {}

  get currentTime(): number { return this.clock.now() / 1000; }

  createBuffer(channels: number, length: number, sampleRate: number): FakeAudioBuffer {
    return new FakeAudioBuffer(channels, length, sampleRate);
  }

  createBufferSource(): FakeSource {
    const source = new FakeSource(this);
    this.sources.push(source);
    return source;
  }

  resume(): Promise<void> {
    this.resumeCalls += 1;
    if (this.state === 'running') return Promise.resolve();
    if (this.resumeBehaviour === 'hang') return new Promise<void>(() => {});
    if (this.resumeBehaviour === 'reject') return Promise.reject(new Error('NotAllowedError'));
    if (this.resumeDelayMs > 0) {
      // A real context needs a moment to open the audio device (long with a Bluetooth headset).
      return new Promise<void>((resolve) => {
        this.clock.setTimeout(() => {
          if (this.state === 'suspended') this.state = 'running';
          resolve();
        }, this.resumeDelayMs);
      });
    }
    this.state = 'running';
    return Promise.resolve();
  }

  decodeAudioData(data: ArrayBuffer): Promise<FakeAudioBuffer> {
    this.decodeCalls.push(data);
    return this.decoded ? Promise.resolve(this.decoded) : Promise.reject(new Error('EncodingError'));
  }

  /** Sources that are audible now or scheduled to be. */
  get playing(): FakeSource[] {
    return this.sources.filter((s) => s.startedAt !== null && !s.stopped && !s.ended);
  }
}
