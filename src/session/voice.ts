// The interviewer's voice and turn-taking: speak a line, keep the microphone from hearing it
// (no headphones) or let the candidate cut it off (headphones), and hold unprompted lines until
// the candidate has stopped talking.

import type { SessionCore } from './core';

/** Longest time a line may wait for the candidate to go quiet before it is said anyway. */
const QUIET_CAP_MS = 12_000;
const QUIET_POLL_MS = 250;
/** An interim caption that has not changed for this long no longer counts as "still talking". */
const INTERIM_STALE_MS = 3000;
// Deadlock guard for playback: far longer than any voice needs for the line, so it only fires
// when speak() never settles. Then the queue moves on instead of freezing the interview.
const SPEAK_BASE_MS = 8000;
const SPEAK_MS_PER_CHAR = 120;

export interface Voice {
  /**
   * Speaks one line; resolves when playback ended, was interrupted, or failed. Never rejects.
   * `localOnly`: this line must not be given to the cloud voice.
   */
  speak(text: string, opts?: { rate?: number; localOnly?: boolean }): Promise<void>;
  stop(): void;
  readonly speaking: boolean;
  /** Voice activity from the recogniser: the candidate started, is mid-sentence, or finished. */
  heard(kind: 'start' | 'interim' | 'final', text?: string): void;
  /** True when the candidate is not mid-sentence and has not been heard for `minQuietMs`. */
  isQuiet(minQuietMs: number): boolean;
  /** Resolves once isQuiet(minQuietMs), or after a cap so that noise cannot block the interviewer. */
  waitForQuiet(minQuietMs: number): Promise<void>;
  /** Gives the microphone back if it is still held for playback (finish, dispose). */
  release(): void;
  /** Asks the cloud voice for lines that will probably be spoken soon. Best effort; each line once. */
  prefetch(texts: string[]): void;
}

export function createVoice(core: SessionCore): Voice {
  const { deps, timers } = core;
  // A replay can start while a line is still playing, so playback is counted, not flagged.
  let active = 0;
  let heldForTts = false;
  let lastVoiceAt = Number.NEGATIVE_INFINITY;
  let interimOpen = false;
  /** Lines already handed to the voice, prefetched or spoken: not worth asking for again. */
  const requested = new Set<string>();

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
    // Without headphones the microphone would transcribe the interviewer's own voice.
    if (!deps.headphones) {
      heldForTts = true;
      try {
        deps.speech.pause('tts');
      } catch (err) {
        heldForTts = false;
        console.warn('[session] could not pause the microphone', err);
      }
    }
    core.setMic({ speaking: true });
  }

  function end(): void {
    active -= 1;
    if (active > 0) return;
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

  async function speak(text: string, opts: { rate?: number; localOnly?: boolean } = {}): Promise<void> {
    if (!core.alive()) return;
    const rate = opts.rate ?? 1;
    requested.add(text.trim());
    begin();
    try {
      const capMs = SPEAK_BASE_MS + (text.length * SPEAK_MS_PER_CHAR) / Math.min(1, Math.max(0.5, rate));
      const playback = Promise.resolve().then(() => deps.speaker.speak(text, {
        ...(rate !== 1 ? { rate } : {}),
        ...(opts.localOnly === true || !deps.online() ? { localOnly: true } : {}),
      }));
      const result = await timers.withTimeout(playback, capMs);
      if (result.ok) {
        if (result.value.voice === 'cloud') {
          core.memory.cloudVoiceLines += 1;
          core.noteCloudVoice();
        }
      } else if (result.reason === 'timeout') {
        stop();
      } else if (result.reason === 'error') {
        // The line is already in the transcript; a silent voice must not stop the interview.
        console.warn('[session] the voice failed', result.error);
      }
    } finally {
      end();
    }
  }

  function isQuiet(minQuietMs: number): boolean {
    const since = timers.now() - lastVoiceAt;
    if (interimOpen && since < INTERIM_STALE_MS) return false;
    return since >= minQuietMs;
  }

  async function waitForQuiet(minQuietMs: number): Promise<void> {
    const deadline = timers.now() + QUIET_CAP_MS;
    while (core.live() && !isQuiet(minQuietMs) && timers.now() < deadline) {
      await timers.sleep(QUIET_POLL_MS);
    }
  }

  function prefetch(texts: string[]): void {
    const status = core.store.get().status;
    if (!core.alive() || (status !== 'preparing' && status !== 'live')) return;
    // Muted or offline there is no cloud voice to fetch from.
    if (core.store.get().voiceMuted || !deps.online()) return;
    const fresh: string[] = [];
    for (const raw of texts) {
      const text = raw.trim();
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
  }

  return {
    speak,
    stop,
    prefetch,
    get speaking() {
      return active > 0;
    },
    heard(kind, text = '') {
      if (kind === 'final') {
        interimOpen = false;
        return;
      }
      if (kind === 'interim') {
        interimOpen = text.trim() !== '';
        if (!interimOpen) return;
      }
      lastVoiceAt = timers.now();
    },
    isQuiet,
    waitForQuiet,
    release,
  };
}
