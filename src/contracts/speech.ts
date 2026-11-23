// Speech contract: on-device speech-to-text, interviewer voice, and the hold-key Chinese helper.

export type MicState =
  | 'off'           // not started
  | 'starting'
  | 'listening'
  | 'paused'        // temporarily ignoring input (interviewer speaking without headphones, or Chinese help active)
  | 'denied'        // microphone permission refused
  | 'unsupported'   // no SpeechRecognition in this browser
  | 'error';

export interface FinalUtterance {
  id: string;
  text: string;
  /** 0–1; 0 when the recogniser reports none. */
  confidence: number;
  /** performance.now() values. */
  startedAt: number;
  endedAt: number;
}

export type Unsubscribe = () => void;

export interface SpeechInputEvents {
  /** The words being spoken right now (replaces the previous interim text). '' clears it. */
  interim: (text: string) => void;
  /**
   * One finished thought: recogniser finals are merged until the speaker pauses for about a
   * second, so the interviewer never answers mid-sentence.
   */
  final: (utterance: FinalUtterance) => void;
  /** The candidate started speaking (used to cut the interviewer off). */
  speechStart: () => void;
  state: (state: MicState) => void;
}

export interface SpeechAvailability {
  supported: boolean;
  /** On-device recognition for en-US: 'available' | 'downloadable' | 'downloading' | 'unavailable'. */
  onDevice: 'available' | 'downloadable' | 'downloading' | 'unavailable';
}

export interface SpeechInput {
  readonly state: MicState;
  /** True when recognition runs on this device (processLocally). False means cloud recognition by the browser. */
  readonly local: boolean;
  availability(): Promise<SpeechAvailability>;
  /** Downloads the on-device English pack. Call from a user gesture. */
  install(): Promise<boolean>;
  /** Starts listening and keeps listening: restarts by itself when the recogniser session ends. */
  start(): Promise<void>;
  stop(): void;
  /** Reference-counted by reason: input is ignored while any reason is active. */
  pause(reason: 'tts' | 'zh' | 'user'): void;
  resume(reason: 'tts' | 'zh' | 'user'): void;
  /** Technical phrases to bias recognition ('sliding window', 'hash map'). */
  setPhrases(phrases: string[]): void;
  on<E extends keyof SpeechInputEvents>(event: E, cb: SpeechInputEvents[E]): Unsubscribe;
}

export type SpeakerState = 'idle' | 'loading' | 'speaking';

export interface SpeakOpts {
  /** Playback rate; 1 = normal, 0.8 = "more slowly". */
  rate?: number;
  /** Use the browser voice even when the cloud voice is available (offline, or to be instant). */
  localOnly?: boolean;
}

export interface SpokenInfo {
  /** Which voice actually spoke. */
  voice: 'cloud' | 'browser' | 'none';
  /** True when playback was cut off by stop() or by the candidate speaking. */
  interrupted: boolean;
}

export interface Speaker {
  readonly state: SpeakerState;
  /** Speaks one interviewer line; resolves when playback ends or is interrupted. A new call stops the previous one. */
  speak(text: string, opts?: SpeakOpts): Promise<SpokenInfo>;
  stop(): void;
  /** When true nothing is spoken (captions only); speak() resolves at once with voice 'none'. */
  setMuted(muted: boolean): void;
  /** 'cloud' = natural Gemini voice with browser fallback; 'browser' = always the instant browser voice. */
  setVoice(mode: 'cloud' | 'browser'): void;
  /**
   * Fetches and caches the cloud voice for lines that will probably be spoken soon (the opening,
   * "Go ahead and code it"), so their first play starts at once. Best effort, a few at a time, in
   * the background; does nothing when muted, offline, or in browser-voice mode.
   */
  prefetch(texts: string[]): void;
  on(event: 'state', cb: (state: SpeakerState) => void): Unsubscribe;
}

export type PackState = 'available' | 'downloadable' | 'downloading' | 'unavailable';

export interface ZhHelpAvailability {
  /** zh-CN on-device speech recognition. */
  speech: PackState;
  /** Chrome Translator zh → en. */
  translator: PackState;
}

/**
 * Hold-key Chinese help: zh-CN speech → text → on-device translation to English. No model rewrite here.
 * Chrome runs one recogniser at a time: the caller pauses the English SpeechInput (reason 'zh')
 * before begin() and resumes it after end().
 */
export interface ZhHelp {
  availability(): Promise<ZhHelpAvailability>;
  /** Downloads the zh-CN speech pack and the zh→en translator. Call from a user gesture. Progress 0–1. */
  install(onProgress?: (fraction: number) => void): Promise<void>;
  /** Key down: starts zh-CN recognition. Interim Chinese text goes to onInterim. */
  begin(onInterim: (zh: string) => void): Promise<void>;
  /** Key up: stops recognition and translates. null when nothing was heard. */
  end(): Promise<{ zh: string; en: string } | null>;
  /** Typed Chinese. */
  translate(zh: string): Promise<string>;
  /** True when the text is mostly Chinese (LanguageDetector, with a Unicode-range fallback). */
  isChinese(text: string): Promise<boolean>;
  readonly active: boolean;
}
