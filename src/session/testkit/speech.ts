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

  pause(reason: 'tts' | 'zh' | 'user'): void {
    this.log.push(`pause:${reason}`);
    this.reasons.set(reason, (this.reasons.get(reason) ?? 0) + 1);
  }

  resume(reason: 'tts' | 'zh' | 'user'): void {
    this.log.push(`resume:${reason}`);
    const n = (this.reasons.get(reason) ?? 0) - 1;
    if (n <= 0) this.reasons.delete(reason);
    else this.reasons.set(reason, n);
  }

  /** Reasons currently holding the microphone paused. */
  get held(): string[] {
    return [...this.reasons.keys()].sort();
  }

  setPhrases(phrases: string[]): void {
    this.phrases = phrases;
  }

  // ITER2-STUB(session): v0.3 members; make them scriptable (voice times, clips) for the turn assembler tests.
  voiceAt = 0;
  audio: AudioPath = { capture: 'off', trackFed: false, punctuation: false, reason: null };

  lastVoiceAt(): number {
    return this.voiceAt;
  }

  async clip(): Promise<Blob | null> {
    return null;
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
    if (this.translateError) throw this.translateError;
    return this.translations[zh] ?? `translated ${zh.length} characters`;
  }

  async isChinese(text: string): Promise<boolean> {
    const cjk = [...text].filter((ch) => /[一-鿿]/.test(ch)).length;
    return cjk * 2 >= [...text.replace(/\s/g, '')].length;
  }

  // ITER2-STUB(session): v0.3 members.
  async endHold(): Promise<ZhHold | null> {
    const heard = await this.end();
    return heard ? { zh: heard.zh, en: heard.en, clip: null, durationMs: 0 } : null;
  }

  warmUp(): void {
    this.log.push('warmUp');
  }

  readiness(): ZhReadiness {
    return { state: 'ready' };
  }

  onReadiness(): Unsubscribe {
    return () => {};
  }
}
