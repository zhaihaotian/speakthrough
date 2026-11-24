// Speech contract: on-device speech-to-text, interviewer voice, and the hold-key Chinese helper.
// v0.3: the app owns the microphone. One getUserMedia track (opened in the Start click) feeds the
// draft recogniser (start(track)), a 16 kHz mono PCM ring buffer (AudioWorklet) for clips, and an
// energy VAD (lastVoiceAt). The session's turn assembler decides when a turn ends; this module only
// reports segments, interim text, voice activity and audio.

import type { TurnLang } from './interview';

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
  /** The words being spoken right now (replaces the previous interim text). '' clears it. Live draft for the growing bubble. */
  interim: (text: string) => void;
  /**
   * One recogniser segment: finals merged until the words stop changing for about a second. In
   * v0.3 this is NOT a turn: the session's turn assembler joins segments into one candidate turn and
   * decides when it ends (from lastVoiceAt()). Words are never dropped when the recogniser stalls
   * or restarts (v0.3: no stall abort). Measured: Chrome never finalises the last sentence by
   * silence, so an interim unchanged for 800 ms is PROMOTED to a segment; when the recogniser later
   * finalises that same result, words already emitted are never emitted again (only words beyond
   * them, if any).
   */
  final: (utterance: FinalUtterance) => void;
  /** The candidate started speaking (used to cut the interviewer off). */
  speechStart: () => void;
  state: (state: MicState) => void;
  /** v0.3: the energy VAD changed state (true = voice now). Hysteresis inside; at most a few events a second. */
  voice: (active: boolean) => void;
  /** v0.3: the audio path changed (see AudioPath). */
  audio: (path: AudioPath) => void;
}

/**
 * v0.3: readiness of the app-owned audio path.
 * - 'off': not started.
 * - 'live': our getUserMedia track feeds the recogniser, the ring buffer and the VAD: clip() and
 *   lastVoiceAt() are exact.
 * - 'recogniserOnly': getUserMedia or the AudioWorklet failed (or no audio arrived); Chrome's
 *   recogniser opened its own microphone (iteration-1 behaviour). clip() returns null; lastVoiceAt()
 *   is the time of the last interim/final change.
 * Only start(track) failing while our capture works is 'live' with `trackFed: false` (lead decision):
 * the recogniser falls back to start() on its own microphone, while the ring buffer and the VAD still
 * record our track, so clip() and lastVoiceAt() stay exact.
 */
export interface AudioPath {
  capture: 'off' | 'live' | 'recogniserOnly';
  /** The recogniser accepted our track (start(track)). */
  trackFed: boolean;
  /**
   * unspokenPunctuation is on. Always false in v0.3: measured, with it on no final arrives before
   * stop() and the second sentence is lost (punctuation comes from hearTurn instead).
   */
  punctuation: boolean;
  /** Why capture is not 'live', in plain English; null otherwise. */
  reason: string | null;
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
  /**
   * Starts listening and keeps listening: restarts by itself when the recogniser session ends.
   * v0.3: call it synchronously inside the Start click. Its first step (before anything is awaited)
   * is the one getUserMedia({ audio: { echoCancellation, noiseSuppression, autoGainControl,
   * channelCount: 1 } }) of the interview; the track is kept until stop() and reused by every
   * recogniser restart and by the Chinese hold. In the same synchronous part of the click it also
   * calls SpeechRecognition.install({ langs, processLocally: true }) when the last known availability
   * is not 'available' (measured: a new origin reports 'downloadable' and start() fails with
   * 'language-not-supported' until install() runs in a gesture), and creates or resume()s the
   * AudioContext (it starts 'suspended' on an origin without mic permission). Any failure there
   * falls back to 'recogniserOnly' (see AudioPath). start() does not reject when no recogniser exists:
   * it resolves with state 'unsupported' (iteration-1 behaviour; typing still works).
   */
  start(): Promise<void>;
  stop(): void;
  /** Reference-counted by reason: input is ignored while any reason is active. */
  pause(reason: 'tts' | 'zh' | 'user'): void;
  resume(reason: 'tts' | 'zh' | 'user'): void;
  /**
   * Phrases to bias recognition. v0.3: the session passes problem nouns, entry and parameter names,
   * spoken DSA forms and identifiers from the live code; may be called at any time (at most every
   * 20 s); applied at the next recogniser restart.
   */
  setPhrases(phrases: string[]): void;
  on<E extends keyof SpeechInputEvents>(event: E, cb: SpeechInputEvents[E]): Unsubscribe;
  /**
   * v0.3: performance.now() of the last voiced 20 ms frame (energy VAD over the owned track); in
   * 'recogniserOnly' the time of the last interim/final change; 0 before any speech.
   */
  lastVoiceAt(): number;
  /**
   * v0.3: the audio between two performance.now() times as a WAV Blob (audio/wav, 16 kHz, mono,
   * 16-bit PCM). The caller pads the range (routing.hearing.padMs). A range longer than 30 s is cut
   * to its first 30 s (ask for pieces). null when capture is not 'live' or the range has left the
   * ring buffer (about 90 s are kept).
   */
  clip(from: number, to: number): Promise<Blob | null>;
  /** v0.3: the audio path now. */
  readonly audio: AudioPath;
}

export type SpeakerState = 'idle' | 'loading' | 'speaking';

export interface SpeakOpts {
  /** Playback rate; 1 = normal, 0.8 = "more slowly". */
  rate?: number;
  /** Use the browser voice even when the cloud voice is available (offline, or to be instant). */
  localOnly?: boolean;
  /**
   * v0.3, private mode: only a voice that runs on this device may read the line (never the cloud
   * voice, never a browser voice whose `localService` is false: Chrome's online voices send the text
   * to a speech service). When this browser has no such English voice the line is not spoken:
   * speak() resolves at once with voice 'none' and the line stays as text.
   */
  deviceOnly?: boolean;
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
  /**
   * v0.3: does this browser have an English voice that runs on the device (`localService` true)?
   * Waits for the voice list (it loads late in Chrome), at most about 2 s. Linux Chrome often has
   * none: only online voices. Setup and the room use it for honest copy in private mode.
   */
  deviceVoice(): Promise<boolean>;
  on(event: 'state', cb: (state: SpeakerState) => void): Unsubscribe;
}

export type PackState = 'available' | 'downloadable' | 'downloading' | 'unavailable';

export interface ZhHelpAvailability {
  /** zh-CN on-device speech recognition. */
  speech: PackState;
  /** Chrome Translator zh → en. */
  translator: PackState;
}

/** v0.3: Chinese help readiness (the Translator path, used on machines without Nano audio input). */
export type ZhReadiness =
  | { state: 'ready' }
  | { state: 'downloading'; fraction: number }
  | { state: 'idle' }                       // nothing started yet (no gesture seen)
  | { state: 'unavailable'; reason: string };

/** v0.3: one Chinese hold, with its audio. */
export interface ZhHold {
  /** What the zh-CN recogniser heard ('' when it heard nothing or did not run). Always kept, never thrown away. */
  zh: string;
  /** Translator English, or null while the translator is missing or still downloading (the session then uses hearTurn on `clip`). */
  en: string | null;
  /** The held audio (WAV, as SpeechInput.clip) for hearTurn purpose 'zhHold'; null when capture is not 'live'. */
  clip: Blob | null;
  durationMs: number;
}

/**
 * Hold-key Chinese help: zh-CN speech → text → on-device translation to English. No model rewrite here.
 * v0.3: on machines where Nano takes audio, the session sends ZhHold.clip to hearTurn ('zhHold')
 * and the Translator is not needed; elsewhere the Translator path stays (warmed up in the Start click).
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
  /**
   * v0.3: key up, with the audio. Replaces end() in the v0.3 session. Never rejects for a missing
   * translator: `en` is then null and `zh` and `clip` are still returned. null when nothing was
   * heard and no audio was captured.
   */
  endHold(): Promise<ZhHold | null>;
  /** v0.3: starts the zh speech pack and Translator downloads if needed. Call inside a user gesture (Setup click, Start). Idempotent, never throws. */
  warmUp(): void;
  /** v0.3 */
  readiness(): ZhReadiness;
  onReadiness(cb: (r: ZhReadiness) => void): Unsubscribe;
}

/**
 * v0.3 (P1): the Setup screen's mic check. Say one sentence; it shows what the draft recogniser and
 * what the on-device model heard. src/speech/index.ts → createMicCheck.
 */
export interface MicCheck {
  /** Opens the microphone (call from the click) and listens. */
  start(): Promise<void>;
  /** Stops listening (or after 10 s by itself) and hears the clip. */
  stop(): Promise<MicCheckResult>;
  /** Live draft while listening. */
  onDraft(cb: (text: string) => void): Unsubscribe;
  dispose(): void;
}

export interface MicCheckResult {
  /** The draft recogniser's words. */
  draft: string;
  /** What Gemini Nano heard (hearTurn), or null when it could not run. */
  heard: string | null;
  lang: TurnLang | null;
  /** Plain-English reason when something did not work (no microphone, no audio model). */
  problem: string | null;
}
