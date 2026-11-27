// Hand-written fakes for the microphone and the interviewer's voice.

import type {
  MicState, Speaker, SpeakerState, SpeakOpts, SpeechInput, SpeechInputEvents, SpokenInfo, Unsubscribe,
} from '@/contracts';
import { Emitter } from '@/shared/emitter';
import type { Deferred } from './fakes';

/**
 * The microphone: its state, the VAD (voiceOn / voiceOff on the harness clock) and clips that name
 * their range ("from-to"), so a fake engine can tell which words a clip holds. While paused for
 * the interviewer the VAD hears nothing, as the real one.
 */
export class FakeSpeech implements SpeechInput {
  state: MicState = 'off';
  problem: string | null = null;
  /** What start() leads to. */
  startOutcome: MicState = 'listening';
  /** When set, start() waits for it (an open permission prompt). */
  startGate: Deferred<void> | null = null;
  readonly log: string[] = [];
  private pauses = 0;
  private readonly emitter = new Emitter<SpeechInputEvents>();
  listeners = 0;

  async start(): Promise<void> {
    this.log.push('start');
    this.setState('starting');
    if (this.startGate) await this.startGate.promise;
    if (this.startOutcome === 'error') this.problem = 'The microphone could not be opened.';
    this.setState(this.startOutcome);
  }

  stop(): void {
    this.log.push('stop');
    this.pauses = 0;
    this.setState('off');
  }

  pause(reason: 'tts'): void {
    this.log.push(`pause:${reason}`);
    this.pauses += 1;
    // Entering the gate ends an open voice first, as the real VAD does.
    if (this.pauses === 1 && this.talking) {
      this.voiceAt = this.clock();
      this.emitter.emit('voice', false);
    }
  }

  resume(reason: 'tts'): void {
    this.log.push(`resume:${reason}`);
    if (this.pauses === 0) return;
    this.pauses -= 1;
    // The gate reopens with the candidate still talking: the VAD reports that voice now.
    if (this.pauses === 0 && this.talking) {
      this.voiceAt = this.clock();
      this.emitter.emit('voice', true);
    }
  }

  /** Pauses holding the microphone now. */
  get paused(): number {
    return this.pauses;
  }

  /** performance.now() of the last voiced frame while the candidate is not talking. */
  voiceAt = 0;
  /** The clock lastVoiceAt() reads while `talking` (the harness wires the fake clock in). */
  clock: () => number = () => 0;
  /** True between voiceOn() and voiceOff(): lastVoiceAt() follows the clock. */
  talking = false;
  /** Every clip() asked for, in order. */
  readonly clips: { from: number; to: number }[] = [];
  /** What clip() gives; null = the microphone is not recording. Default: a WAV-typed Blob naming the range. */
  clipResult: ((from: number, to: number) => Blob | null) | null = (from, to) =>
    new Blob([`${Math.round(from)}-${Math.round(to)}`], { type: 'audio/wav' });

  lastVoiceAt(): number {
    return this.talking && this.pauses === 0 ? this.clock() : this.voiceAt;
  }

  async clip(from: number, to: number): Promise<Blob | null> {
    this.clips.push({ from, to });
    return this.clipResult ? this.clipResult(from, to) : null;
  }

  /** The VAD hears voice from now on. */
  voiceOn(): void {
    this.talking = true;
    if (this.pauses > 0) return;
    this.voiceAt = this.clock();
    this.emitter.emit('voice', true);
  }

  /** The VAD hears silence from now on; the last voiced frame was now. */
  voiceOff(): void {
    this.talking = false;
    if (this.pauses > 0) return;
    this.voiceAt = this.clock();
    this.emitter.emit('voice', false);
  }

  on<E extends keyof SpeechInputEvents>(event: E, cb: SpeechInputEvents[E]): Unsubscribe {
    this.listeners += 1;
    const off = this.emitter.on(event, cb);
    return () => {
      this.listeners -= 1;
      off();
    };
  }

  setState(state: MicState): void {
    this.state = state;
    this.emitter.emit('state', state);
  }
}

export class FakeSpeaker implements Speaker {
  state: SpeakerState = 'idle';
  readonly spoken: { text: string; opts: SpeakOpts | undefined }[] = [];
  /** Every prefetch() call, in order. */
  readonly prefetched: string[][] = [];
  /** true: speak() resolves at once. false: it plays until finish() or stop(). */
  auto = true;
  voice: SpokenInfo['voice'] = 'cloud';
  stops = 0;
  unlocks = 0;
  private current: ((info: SpokenInfo) => void) | null = null;

  speak(text: string, opts?: SpeakOpts): Promise<SpokenInfo> {
    this.spoken.push({ text, opts });
    if (this.auto) return Promise.resolve({ voice: this.voice, interrupted: false });
    this.settle(true);
    this.state = 'speaking';
    return new Promise<SpokenInfo>((resolve) => { this.current = resolve; });
  }

  get playing(): boolean {
    return this.current !== null;
  }

  texts(): string[] {
    return this.spoken.map((s) => s.text);
  }

  private settle(interrupted: boolean): void {
    const resolve = this.current;
    this.current = null;
    this.state = 'idle';
    resolve?.({ voice: this.voice, interrupted });
  }

  /** The line played to its end. */
  finish(): void {
    this.settle(false);
  }

  stop(): void {
    this.stops += 1;
    this.settle(true);
  }

  unlock(): void {
    this.unlocks += 1;
  }

  prefetch(texts: string[]): void {
    this.prefetched.push([...texts]);
  }

  on(): Unsubscribe {
    return () => {};
  }
}
