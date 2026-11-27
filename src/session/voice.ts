// The interviewer's voice and the floor: a line plays while the microphone waits (it never hears
// the interviewer), a line the voice could not play leaves a note under its caption, and the
// candidate's quiet is read from the VAD.

import type { SessionCore } from './core';
import { spokenText } from './spokenCode';

/** How one line's playback ended. `interrupted`: cut off (stop(), the next line) before its end. */
export interface SpeakOutcome {
  interrupted: boolean;
  /**
   * A line that yields was talked into: voice was going on when the microphone reopened after it
   * (wave 7, decision 3). The candidate did not take it in, so it counts as not said. Absent = false.
   */
  talkedInto?: boolean;
  /** The voice could not play the line (its request is retried once first). Absent = false. */
  failed?: boolean;
}

export interface SpeakOptions {
  rate?: number;
  /** A reply to an explanation: voice going on when the line ends means it was not heard. */
  yields?: boolean;
}

export interface Voice {
  /** Speaks one line; resolves when playback ended, was interrupted, or failed. Never rejects. */
  speak(text: string, opts?: SpeakOptions): Promise<SpeakOutcome>;
  stop(): void;
  /** Creates or resumes the speaker's audio. Call it synchronously inside the Start click. */
  unlock(): void;
  readonly speaking: boolean;
  /** True when the VAD has heard no voice for `minQuietMs`. */
  isQuiet(minQuietMs: number): boolean;
  /** Gives the microphone back if it is still held for playback (finish, dispose). */
  release(): void;
  /** Asks the voice for lines that will probably be spoken soon. Best effort; each line once. */
  prefetch(texts: string[]): void;
  /** Milliseconds since the last line with sound stopped playing (Infinity before the first). */
  msSinceLine(): number;
  /** When the last line started (-Infinity before the first). */
  lastLineStartMs(): number;
}

export const VOICE_FAILED_NOTE = "The interviewer's voice could not play that line. Press ↻ Replay to hear it.";

// Deadlock guard for playback: longer than the voice needs for the line, with the wait for its
// first audio and its one retry, so it only fires when speak() never settles. Then the queue moves
// on and the interview does not freeze.
const SPEAK_BASE_MS = 25_000;
const SPEAK_MS_PER_CHAR = 120;
/**
 * The microphone reopened after a yielding line, and voice is heard this soon after: it was going
 * on under the line. The VAD needs about 100 ms of voiced frames to report an onset, so voice that
 * was going on shows up within this; an answer started after the line ended mostly comes later.
 */
const GATE_ONSET_MS = 300;
/** A voiced frame this recent counts as voice still going on. */
const STILL_VOICED_MS = 100;

export function createVoice(core: SessionCore): Voice {
  const { deps, timers } = core;
  // A replay can start while a line is still playing, so playback is counted, not flagged.
  let active = 0;
  let heldForTts = false;
  let lastLineStartMs = Number.NEGATIVE_INFINITY;
  /** When playback last stopped with sound. */
  let lastEndAt = Number.NEGATIVE_INFINITY;
  /** Lines already handed to the voice, prefetched or spoken: not worth asking for again. */
  const requested = new Set<string>();

  function hold(): void {
    heldForTts = true;
    try {
      deps.speech.pause('tts');
    } catch (err) {
      heldForTts = false;
      console.warn('[session] could not pause the microphone', err);
    }
  }

  function release(): void {
    if (!heldForTts) return;
    heldForTts = false;
    try {
      deps.speech.resume('tts');
    } catch (err) {
      console.warn('[session] could not resume the microphone', err);
    }
  }

  function begin(): void {
    active += 1;
    if (active > 1) return;
    hold();
    core.setMic({ speaking: true });
  }

  function end(audible: boolean): void {
    active -= 1;
    if (active > 0) return;
    if (audible) lastEndAt = timers.now();
    release();
    core.setMic({ speaking: false });
  }

  function stop(): void {
    try {
      deps.speaker.stop();
    } catch (err) {
      console.warn('[session] could not stop the voice', err);
    }
  }

  /** The VAD's last voiced frame; 0 (never) before any voice. */
  function voicedAt(): number {
    try {
      return deps.speech.lastVoiceAt();
    } catch {
      return 0;
    }
  }

  async function speak(raw: string, opts: SpeakOptions = {}): Promise<SpeakOutcome> {
    if (!core.alive()) return { interrupted: true };
    const rate = opts.rate ?? 1;
    const text = spokenText(raw);
    requested.add(text.trim());
    lastLineStartMs = timers.now();
    begin();
    let interrupted = false;
    let failed = false;
    let audible = false;
    let gatedEnd = false;
    try {
      const capMs = SPEAK_BASE_MS + (text.length * SPEAK_MS_PER_CHAR) / Math.min(1, Math.max(0.5, rate));
      const playback = Promise.resolve().then(() => deps.speaker.speak(text, rate !== 1 ? { rate } : {}));
      const result = await timers.withTimeout(playback, capMs);
      if (result.ok) {
        interrupted = result.value.interrupted;
        failed = result.value.failed === true;
        audible = result.value.voice !== 'none';
        if (result.value.voice === 'cloud') {
          core.memory.cloudVoiceLines += 1;
          core.noteCloudVoice();
        }
      } else if (result.reason === 'timeout') {
        stop();
        interrupted = true;
        audible = true;
      } else if (result.reason === 'error') {
        failed = true;
        console.warn('[session] the voice failed', result.error);
      }
    } finally {
      gatedEnd = heldForTts && active === 1;
      end(audible);
    }
    if (failed && core.live()) core.addLine({ who: 'system', text: VOICE_FAILED_NOTE });
    let talkedInto = false;
    if (gatedEnd && audible && opts.yields === true && !interrupted && core.live()) {
      const reopenedAt = timers.now();
      await timers.sleep(GATE_ONSET_MS);
      const voiced = voicedAt();
      talkedInto = voiced >= reopenedAt && voiced >= timers.now() - STILL_VOICED_MS;
    }
    return { interrupted, ...(talkedInto ? { talkedInto: true } : {}), ...(failed ? { failed: true } : {}) };
  }

  return {
    speak,
    stop,
    unlock() {
      try {
        deps.speaker.unlock();
      } catch (err) {
        console.warn('[session] could not start the audio for the voice', err);
      }
    },
    get speaking() {
      return active > 0;
    },
    isQuiet(minQuietMs) {
      const at = voicedAt();
      return at <= 0 || timers.now() - at >= minQuietMs;
    },
    release,
    prefetch(texts) {
      const status = core.store.get().status;
      if (!core.alive() || (status !== 'preparing' && status !== 'live')) return;
      const fresh: string[] = [];
      for (const raw of texts) {
        const text = spokenText(raw).trim();
        if (text === '' || requested.has(text)) continue;
        requested.add(text);
        fresh.push(text);
      }
      if (fresh.length === 0) return;
      try {
        deps.speaker.prefetch(fresh);
      } catch (err) {
        console.warn('[session] could not prefetch the voice', err);
      }
    },
    msSinceLine() {
      return active > 0 ? 0 : timers.now() - lastEndAt;
    },
    lastLineStartMs() {
      return lastLineStartMs;
    },
  };
}
