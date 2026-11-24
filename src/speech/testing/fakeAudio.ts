// Stand-ins for Web Audio and speechSynthesis, driven by the FakeClock: audio "plays" as the
// test moves time forward.

import type { AudioBufferLike, AudioContextLike, AudioSourceLike } from '../cloudPlayer';
import type { SynthLike, UtteranceSpec, VoiceLike } from '../browserVoice';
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

export const VOICES = {
  usLocal: { name: 'US local', lang: 'en-US', localService: true },
  usNetwork: { name: 'US network', lang: 'en-US', localService: false },
  gbLocal: { name: 'GB local', lang: 'en-GB', localService: true },
  gbNetwork: { name: 'GB network', lang: 'en_GB', localService: false },
  zhLocal: { name: 'Mandarin', lang: 'zh-CN', localService: true },
} satisfies Record<string, VoiceLike>;

export class FakeSynth implements SynthLike {
  voices: VoiceLike[] = [VOICES.zhLocal, VOICES.gbLocal, VOICES.usNetwork, VOICES.usLocal];
  readonly spoken: UtteranceSpec[] = [];
  cancelCalls = 0;
  /** 'speak' plays each utterance for msPerChar per character; the others never start or fail at once. */
  behaviour: 'speak' | 'silent' | 'error' | 'throw' = 'speak';
  msPerChar = 50;
  private current: { spec: UtteranceSpec; timers: unknown[] } | null = null;

  constructor(private readonly clock: FakeClock) {}

  get speaking(): boolean { return this.current !== null; }
  get pending(): boolean { return false; }
  getVoices(): VoiceLike[] { return this.voices; }

  speak(spec: UtteranceSpec): void {
    if (this.behaviour === 'throw') throw new Error('speechSynthesis is broken');
    this.spoken.push(spec);
    if (this.behaviour === 'silent') return;
    if (this.behaviour === 'error') {
      this.clock.setTimeout(() => { spec.onerror('synthesis-failed'); }, 0);
      return;
    }
    const entry = { spec, timers: [] as unknown[] };
    this.current = entry;
    entry.timers.push(this.clock.setTimeout(() => { spec.onstart(); }, 10));
    entry.timers.push(this.clock.setTimeout(() => {
      if (this.current === entry) this.current = null;
      spec.onend();
    }, 10 + (spec.text.length * this.msPerChar) / spec.rate));
  }

  cancel(): void {
    this.cancelCalls += 1;
    const entry = this.current;
    if (!entry) return;
    this.current = null;
    for (const t of entry.timers) this.clock.clearTimeout(t);
    // Chrome reports the cut-off utterance asynchronously.
    this.clock.setTimeout(() => { entry.spec.onerror('interrupted'); }, 0);
  }

  get texts(): string[] { return this.spoken.map((s) => s.text); }

  private readonly voicesListeners = new Set<() => void>();

  onVoicesChanged(cb: () => void): () => void {
    this.voicesListeners.add(cb);
    return () => { this.voicesListeners.delete(cb); };
  }

  /** Chrome's `voiceschanged`: the voice list has (finally) loaded. */
  fireVoicesChanged(): void {
    for (const cb of [...this.voicesListeners]) cb();
  }
}
