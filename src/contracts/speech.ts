// Speech contract: the microphone (input) and the interviewer's voice (output).
// Input: the app owns the microphone. One getUserMedia track, opened in the Start click, feeds a
// 16 kHz mono PCM ring buffer (AudioWorklet) for clips and an energy VAD (lastVoiceAt). Words come
// only from the speech engine chosen in Setup (AiClient.run('hearTurn')): the session's captioner
// hears the clips this module cuts.

import type { SpeechEngine } from './ai';
import type { TurnLang } from './interview';

export type MicState =
  | 'off'        // not started, or stopped
  | 'starting'   // getUserMedia asked, no audio yet
  | 'listening'
  | 'paused'     // the interviewer is speaking: the VAD ignores the room
  | 'denied'     // microphone permission refused
  | 'error';     // the microphone or the recorder failed (SpeechInput.problem says why)

export type Unsubscribe = () => void;

export interface SpeechInputEvents {
  state: (state: MicState) => void;
  /** The energy VAD changed state (true = voice now). Hysteresis inside; at most a few events a second. */
  voice: (active: boolean) => void;
}

export interface SpeechInput {
  readonly state: MicState;
  /** Why the state is 'error', in plain English; null otherwise. */
  readonly problem: string | null;
  /**
   * Opens the microphone. Call it synchronously inside the Start click: its first statement is the
   * one getUserMedia({ audio: { echoCancellation, noiseSuppression, autoGainControl, channelCount: 1 } })
   * of the interview, and the AudioContext is created and resumed before anything is awaited.
   * Resolves once the state has left 'starting' ('listening', 'denied' or 'error'). Never rejects.
   */
  start(): Promise<void>;
  /** Ends the track; the next start() asks for a new one. */
  stop(): void;
  /** Reference-counted: while paused the VAD reports no voice and lastVoiceAt() stands still. Recording goes on. */
  pause(reason: 'tts'): void;
  resume(reason: 'tts'): void;
  on<E extends keyof SpeechInputEvents>(event: E, cb: SpeechInputEvents[E]): Unsubscribe;
  /** performance.now() of the last voiced 20 ms frame; 0 before any speech. */
  lastVoiceAt(): number;
  /**
   * The audio between two performance.now() times as a WAV Blob (audio/wav, 16 kHz, mono, 16-bit
   * PCM). A range longer than 30 s is cut to its first 30 s. null when the microphone is not
   * recording or the range has left the ring buffer (about 90 s are kept).
   */
  clip(from: number, to: number): Promise<Blob | null>;
}

export type SpeakerState = 'idle' | 'loading' | 'speaking';

export interface SpeakOpts {
  /** Speaking rate; 1 = normal, 0.8 = "more slowly". */
  rate?: number;
}

export interface SpokenInfo {
  /** 'browser' once the browser's voice started speaking the line; 'none' when nothing was said. */
  voice: 'browser' | 'none';
  /** True when the line was cut off by stop() or by the next line. */
  interrupted: boolean;
  /**
   * True when the voice could not speak the line: the browser has no speech synthesis, reported
   * an error, or a sentence did not start. The caption stands and the caller shows the failure.
   * Absent = false.
   */
  failed?: boolean;
}

/** The interviewer's voice: the browser's speech synthesis (window.speechSynthesis). */
export interface Speaker {
  readonly state: SpeakerState;
  /** Speaks one interviewer line; resolves when it ends, is interrupted or fails. Never rejects. A new call stops the previous one. */
  speak(text: string, opts?: SpeakOpts): Promise<SpokenInfo>;
  stop(): void;
  /** Asks the browser for its voices, so they are listed by the first line. Call it in the Start click. */
  unlock(): void;
  on(event: 'state', cb: (state: SpeakerState) => void): Unsubscribe;
}

/**
 * Setup's mic test: say one sentence and the speech engine chosen in Setup hears it. Its own short
 * capture, not the interview's. src/speech/index.ts → createMicCheck.
 */
export interface MicCheck {
  /** Opens the microphone (call from the click) and records for `engine`, at most 10 s. */
  start(engine: SpeechEngine): Promise<void>;
  /** Stops recording (or after 10 s by itself) and hears the clip with the engine. */
  stop(): Promise<MicCheckResult>;
  dispose(): void;
}

export interface MicCheckResult {
  /** What the engine heard; null when it heard nothing or did not answer (`problem` says which). */
  heard: string | null;
  lang: TurnLang | null;
  /** Plain-English reason when something did not work (the microphone, the engine). */
  problem: string | null;
}
