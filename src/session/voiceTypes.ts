// The interviewer's voice as the rest of the session sees it (split out of voice.ts).

/** How one line's playback ended. `interrupted`: cut off (barge-in, stop()) before its end. */
export interface SpeakOutcome {
  interrupted: boolean;
  /**
   * A line that yields was talked into within the onset window (wave 7, decision 3): stopped or
   * not, the candidate did not take it in, so it counts as not said. Absent = false.
   */
  talkedInto?: boolean;
  /**
   * Wave 8, decision 5: a line spoken with `retryOnset` that a bare voice onset stopped (no words
   * yet) ends with the clock time of that stop and no note: the caller decides whether words follow
   * and the line is said again. Absent when anything else ended it.
   */
  onsetStopAt?: number;
}

export interface SpeakOptions {
  rate?: number;
  localOnly?: boolean;
  protect?: boolean;
  /** Only recognised words can cut this line off, never a bare voice onset (the reply to typed text). */
  wordsOnly?: boolean;
  /** A reply to an explanation or a "Go on.": voice that starts just after it began means it was not heard. */
  yields?: boolean;
  /**
   * Stopped by a bare voice onset, the line reports `onsetStopAt` and shows no note (decision 5):
   * the outbox says it again when no words follow. Absent: the note shows at the stop.
   */
  retryOnset?: boolean;
}

export interface VoiceOptions {
  /**
   * How long after a line ends the recogniser's words may still be its echo. v0.3: 0 (the echo
   * filter drops words only while a line is actually playing). Default ECHO_TAIL_MS.
   */
  echoTailMs?: number;
}

export interface Voice {
  /**
   * Speaks one line; resolves when playback ended, was interrupted, or failed. Never rejects.
   * `localOnly`: this line must not be given to the cloud voice.
   * `protect`: the candidate cannot cut this line off by talking (the opening: they need to hear
   * the whole problem). What they say meanwhile is still heard and handled afterwards.
   * A line that makes no sound (text-only private mode, a muted voice) resolves at once and
   * touches neither the microphone nor the echo rules (wave 5, decision 3).
   */
  speak(text: string, opts?: SpeakOptions): Promise<SpeakOutcome>;
  stop(): void;
  readonly speaking: boolean;
  /**
   * Voice activity from the recogniser: the candidate started, is mid-sentence, or finished.
   * With headphones, enough interim words while a line is playing cut that line off (barge-in).
   */
  heard(kind: 'start' | 'interim' | 'final', text?: string): void;
  /**
   * True when `text` is the microphone hearing the interviewer's own line (the candidate ticked
   * headphones but the loudspeaker is on). Such words are not the candidate's: no caption, no
   * transcript line, no barge-in. Always false without headphones: the microphone is paused then.
   */
  echoes(text: string): boolean;
  /** True when the candidate is not mid-sentence and has not been heard for `minQuietMs`. */
  isQuiet(minQuietMs: number): boolean;
  /** Resolves once isQuiet(minQuietMs), or after a cap so that noise cannot block the interviewer. */
  waitForQuiet(minQuietMs: number): Promise<void>;
  /** Gives the microphone back if it is still held for playback (finish, dispose). */
  release(): void;
  /** Asks the cloud voice for lines that will probably be spoken soon. Best effort; each line once. */
  prefetch(texts: string[]): void;
  /** Milliseconds since the last line with sound stopped playing (Infinity before the first). */
  msSinceLine(): number;
  /** When the last line started, also one shown as text only (-Infinity before the first). */
  lastLineStartMs(): number;
  /**
   * True when `text`, heard from audio that started at `atMs`, is the tail of the line that just
   * ended (the loudspeaker). Two words or more, and only after a line whose sound played while the
   * microphone was open (headphones): otherwise nothing could have reached it.
   */
  tailEcho(text: string, atMs: number): boolean;
  /**
   * Private mode: checks once whether the browser has a voice on this device; when it has none,
   * one system line says the interviewer is text only. Nothing in the other modes.
   */
  noteDeviceVoice(): void;
}
