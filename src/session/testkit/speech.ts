// Hand-written fakes for the microphone, the interviewer's voice and Chinese help.

import type {
  AudioPath, MicState, Speaker, SpeakerState, SpeakOpts, SpeechAvailability, SpeechInput, SpeechInputEvents, SpokenInfo,
  Unsubscribe, ZhHelp, ZhHelpAvailability, ZhHold, ZhReadiness,
} from '@/contracts';
import { Emitter } from '@/shared/emitter';
import type { Deferred } from './fakes';

export class FakeSpeech implements SpeechInput {
  state: MicState = 'off';
  local = true;
  /** What start() leads to. 'reject' = start() itself throws. */
  startOutcome: MicState | 'reject' = 'listening';
  /** When set, start() waits for it (an open permission prompt). */
  startGate: Deferred<void> | null = null;
  phrases: string[] = [];
  readonly log: string[] = [];
  private readonly reasons = new Map<string, number>();
  private readonly emitter = new Emitter<SpeechInputEvents>();
  listeners = 0;

  async availability(): Promise<SpeechAvailability> {
    return { supported: true, onDevice: 'available' };
  }

  async install(): Promise<boolean> {
    return true;
  }

  async start(): Promise<void> {
    this.log.push('start');
    this.setState('starting');
    if (this.startGate) await this.startGate.promise;
    if (this.startOutcome === 'reject') {
      this.setState('denied');
      throw new Error('Permission denied');
    }
    this.setState(this.startOutcome);
  }

  /** Words the recogniser is still holding; stop() hands them over as a last final, as the real one does. */
  unfinished = '';

  stop(): void {
    this.log.push('stop');
    if (this.unfinished !== '') {
      const text = this.unfinished;
      this.unfinished = '';
      this.final(text);
    }
    this.setState('off');
  }

  /**
   * The real speech layer flushes the words it still shows as a final when Chinese help pauses it
   * (synchronously, inside pause('zh')). Off by default: older tests script that by hand.
   */
  flushOnZhPause = false;
  /** The interim on show (cleared by a final or a segment). */
  shown = '';

  pause(reason: 'tts' | 'zh' | 'user'): void {
    this.log.push(`pause:${reason}`);
    this.reasons.set(reason, (this.reasons.get(reason) ?? 0) + 1);
    // Entering the gate ends an open voice first, as the real VAD does.
    if (reason === 'tts' && this.gateOnTts && this.talking && this.reasons.get('tts') === 1) {
      this.voiceAt = this.clock();
      this.emitter.emit('voice', false);
    }
    if (reason === 'zh' && this.flushOnZhPause && this.shown !== '') {
      const text = this.shown;
      this.segment(text);
      this.interim('');
    }
  }

  resume(reason: 'tts' | 'zh' | 'user'): void {
    this.log.push(`resume:${reason}`);
    const wasGated = this.gated;
    const n = (this.reasons.get(reason) ?? 0) - 1;
    if (n <= 0) this.reasons.delete(reason);
    else this.reasons.set(reason, n);
    // The gate reopens with the candidate still talking: the VAD reports that voice now.
    if (wasGated && !this.gated && this.talking) {
      this.voiceAt = this.clock();
      this.emitter.emit('voice', true);
    }
  }

  /**
   * The real speech layer gates its VAD while the interviewer's voice plays without headphones
   * (stt.ts pause('tts') → setGate(true)): no 'voice' events and no lastVoiceAt update until the
   * gate reopens (wave-7 session review M1). Off only for a test that wants the old fake.
   */
  gateOnTts = true;

  private get gated(): boolean {
    return this.gateOnTts && this.reasons.has('tts');
  }

  /** Reasons currently holding the microphone paused. */
  get held(): string[] {
    return [...this.reasons.keys()].sort();
  }

  setPhrases(phrases: string[]): void {
    this.phrases = phrases;
  }

  // ---- v0.3: voice activity, the audio path and clips, scriptable for the turn assembler tests.
  /** performance.now() of the last voiced frame while the candidate is not talking. */
  voiceAt = 0;
  /** The clock lastVoiceAt() reads while `talking` (the harness wires the fake clock in). */
  clock: () => number = () => 0;
  /** True between voiceOn() and voiceOff(): lastVoiceAt() follows the clock. */
  talking = false;
  audio: AudioPath = { capture: 'off', trackFed: false, punctuation: false, reason: null };
  /** Every clip() asked for, in order. */
  readonly clips: { from: number; to: number }[] = [];
  /** What clip() gives; null = capture is not live. Default: a small WAV-typed Blob naming the range. */
  clipResult: ((from: number, to: number) => Blob | null) | null = (from, to) =>
    new Blob([`${Math.round(from)}-${Math.round(to)}`], { type: 'audio/wav' });

  lastVoiceAt(): number {
    return this.talking && !this.gated ? this.clock() : this.voiceAt;
  }

  async clip(from: number, to: number): Promise<Blob | null> {
    this.clips.push({ from, to });
    return this.clipResult ? this.clipResult(from, to) : null;
  }

  /** The VAD hears voice from now on. */
  voiceOn(): void {
    this.talking = true;
    if (this.gated) return;
    this.voiceAt = this.clock();
    this.emitter.emit('voice', true);
  }

  /** The VAD hears silence from now on; the last voiced frame was now. */
  voiceOff(): void {
    this.talking = false;
    if (this.gated) return;
    this.voiceAt = this.clock();
    this.emitter.emit('voice', false);
  }

  setAudio(path: AudioPath): void {
    this.audio = path;
    this.emitter.emit('audio', path);
  }

  /** One recogniser segment that does not clear the interim first (as a promoted interim would). */
  segment(text: string): void {
    this.shown = '';
    this.emitter.emit('final', { id: `s${this.log.length}`, text, confidence: 0.9, startedAt: 0, endedAt: 0 });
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

  speechStart(): void {
    this.emitter.emit('speechStart');
  }

  interim(text: string): void {
    this.shown = text;
    this.emitter.emit('interim', text);
  }

  /** One finished utterance, as the recogniser reports it. */
  final(text: string): void {
    this.emitter.emit('interim', '');
    this.emitter.emit('final', { id: `u${this.log.length}`, text, confidence: 0.9, startedAt: 0, endedAt: 0 });
  }
}

export class FakeSpeaker implements Speaker {
  state: SpeakerState = 'idle';
  readonly spoken: { text: string; opts: SpeakOpts | undefined }[] = [];
  /** Every prefetch() call, in order. */
  readonly prefetched: string[][] = [];
  /** true: speak() resolves at once. false: it plays until finish() or stop(). */
  auto = true;
  voice: SpokenInfo['voice'] = 'browser';
  muted = false;
  stops = 0;
  private current: ((info: SpokenInfo) => void) | null = null;

  speak(text: string, opts?: SpeakOpts): Promise<SpokenInfo> {
    this.spoken.push({ text, opts });
    if (this.muted) return Promise.resolve({ voice: 'none', interrupted: false });
    // The real speaker's contract (wave 4, decision 2): deviceOnly with no device voice plays
    // nothing and resolves at once.
    if (opts?.deviceOnly === true && !this.hasDeviceVoice) return Promise.resolve({ voice: 'none', interrupted: false });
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

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  setVoice(): void {}

  /** Does this browser have a voice that runs on the device? Tests set it to false for Linux-like Chrome. */
  hasDeviceVoice = true;

  deviceVoice(): Promise<boolean> {
    return Promise.resolve(this.hasDeviceVoice);
  }

  prefetch(texts: string[]): void {
    this.prefetched.push([...texts]);
  }

  on(): Unsubscribe {
    return () => {};
  }
}

export class FakeZh implements ZhHelp {
  active = false;
  /** What end() returns. */
  heard: { zh: string; en: string } | null = { zh: '左边界只能往右移', en: 'The left boundary can only move right' };
  translations: Record<string, string> = {};
  beginError: Error | null = null;
  translateError: Error | null = null;
  readonly log: string[] = [];
  private onInterim: ((zh: string) => void) | null = null;

  async availability(): Promise<ZhHelpAvailability> {
    return { speech: 'available', translator: 'available' };
  }

  async install(): Promise<void> {}

  async begin(onInterim: (zh: string) => void): Promise<void> {
    this.log.push('begin');
    if (this.beginError) throw this.beginError;
    this.active = true;
    this.onInterim = onInterim;
  }

  interim(zh: string): void {
    this.onInterim?.(zh);
  }

  async end(): Promise<{ zh: string; en: string } | null> {
    this.log.push('end');
    this.active = false;
    return this.heard;
  }

  async translate(zh: string): Promise<string> {
    this.log.push(`translate:${zh}`);
    if (this.translateGate) await this.translateGate.promise;
    if (this.translateError) throw this.translateError;
    return this.translations[zh] ?? `translated ${zh.length} characters`;
  }

  async isChinese(text: string): Promise<boolean> {
    const cjk = [...text].filter((ch) => /[一-鿿]/.test(ch)).length;
    return cjk * 2 >= [...text.replace(/\s/g, '')].length;
  }

  // ---- v0.3: the hold with its audio, warm-up and readiness, scriptable.
  /** What endHold() returns; undefined = built from end() with no audio. */
  hold: ZhHold | null | undefined = undefined;
  ready: ZhReadiness = { state: 'ready' };
  private readonly readinessListeners = new Set<(r: ZhReadiness) => void>();
  /** When set, translate() waits for it. */
  translateGate: Deferred<void> | null = null;

  async endHold(): Promise<ZhHold | null> {
    if (this.hold !== undefined) {
      this.log.push('endHold');
      this.active = false;
      return this.hold;
    }
    const heard = await this.end();
    return heard ? { zh: heard.zh, en: heard.en, clip: null, durationMs: 0 } : null;
  }

  warmUp(): void {
    this.log.push('warmUp');
  }

  readiness(): ZhReadiness {
    return this.ready;
  }

  setReadiness(r: ZhReadiness): void {
    this.ready = r;
    for (const cb of [...this.readinessListeners]) cb(r);
  }

  onReadiness(cb: (r: ZhReadiness) => void): Unsubscribe {
    this.readinessListeners.add(cb);
    return () => { this.readinessListeners.delete(cb); };
  }
}
