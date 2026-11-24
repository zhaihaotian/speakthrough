// The browser's own voice (speechSynthesis): the instant, offline-capable fallback for the cloud
// voice. One sentence per utterance, spoken in a chain.

import type { Timers } from './env';
import { splitSentences } from './sentences';

export interface VoiceLike {
  readonly lang: string;
  readonly localService: boolean;
  readonly name: string;
  readonly default?: boolean;
}

export interface UtteranceSpec {
  text: string;
  lang: string;
  rate: number;
  voice: VoiceLike | null;
  onstart(): void;
  onend(): void;
  onerror(code: string): void;
}

/** The slice of speechSynthesis this module uses, with the utterance construction folded in. */
export interface SynthLike {
  readonly speaking: boolean;
  readonly pending: boolean;
  speak(spec: UtteranceSpec): void;
  cancel(): void;
  getVoices(): VoiceLike[];
  /** Chrome's `voiceschanged` (the list loads late). Optional: without it the list is polled. */
  onVoicesChanged?(cb: () => void): () => void;
}

// Chrome can garbage-collect an utterance that is still speaking, and then its `end` never fires.
// Holding the utterances here, reachable from the module, keeps them alive until they are done.
const alive = new Set<SpeechSynthesisUtterance>();

let adapter: SynthLike | null = null;

/** Wraps the real speechSynthesis (one wrapper per page). null when this browser has none. */
export function browserSynth(): SynthLike | null {
  if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return null;
  if (adapter) return adapter;
  const synth = speechSynthesis;
  adapter = {
    get speaking() { return synth.speaking; },
    get pending() { return synth.pending; },
    cancel: () => {
      synth.cancel();
      alive.clear();
    },
    getVoices: () => synth.getVoices(),
    onVoicesChanged(cb) {
      synth.addEventListener('voiceschanged', cb);
      return () => { synth.removeEventListener('voiceschanged', cb); };
    },
    speak(spec) {
      const utterance = new SpeechSynthesisUtterance(spec.text);
      utterance.lang = spec.lang;
      utterance.rate = spec.rate;
      // The VoiceLike objects handed out by getVoices() above are the browser's own voices.
      if (spec.voice) utterance.voice = spec.voice as SpeechSynthesisVoice;
      utterance.onstart = () => { spec.onstart(); };
      utterance.onend = () => { alive.delete(utterance); spec.onend(); };
      utterance.onerror = (ev) => { alive.delete(utterance); spec.onerror(ev.error); };
      alive.add(utterance);
      synth.speak(utterance);
    },
  };
  return adapter;
}

/**
 * Chrome can silently drop an utterance that is queued in the same breath as a cancel(). Every
 * cancel is timestamped and the next sentence waits this long after it.
 */
const CANCEL_SETTLE_MS = 80;
const lastCancel = new WeakMap<SynthLike, number>();

function cancelSpeech(synth: SynthLike, timers: Timers): void {
  try {
    synth.cancel();
  } catch {
    // Nothing to cancel.
  }
  lastCancel.set(synth, timers.now());
}

const isEnglish = (voice: VoiceLike): boolean => /^en([-_]|$)/i.test(voice.lang);
const isUs = (voice: VoiceLike): boolean => /^en[-_]us$/i.test(voice.lang);

/**
 * The voice for a line: an en-US voice that runs on this device when there is one. Offline, any
 * English voice on this device beats a network voice, which would stay silent.
 */
export function pickVoice(voices: readonly VoiceLike[], online: boolean): VoiceLike | null {
  let best: VoiceLike | null = null;
  let bestScore = 0;
  for (const voice of voices) {
    if (!isEnglish(voice)) continue;
    const us = isUs(voice);
    const local = voice.localService;
    const score = online
      ? (us ? 4 : 0) + (local ? 2 : 0) + (voice.default ? 1 : 0) + 1
      : (local ? 4 : 0) + (us ? 2 : 0) + (voice.default ? 1 : 0) + 1;
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return best;
}

/**
 * The voice for a line that must stay on this device (private mode): an English voice whose
 * `localService` is true, en-US first. Never an online voice: Chrome's online voices send the text
 * to a speech service. null when there is none (measured: Linux Chrome often has only online ones).
 */
export function pickDeviceVoice(voices: readonly VoiceLike[]): VoiceLike | null {
  return pickVoice(voices.filter((voice) => voice.localService), false);
}

/** Generous upper bound for speaking one sentence; past it the `end` event is taken as lost. */
function guardMs(sentence: string, rate: number): number {
  return 4000 + (sentence.length * 130) / Math.max(0.5, rate);
}

export interface BrowserPlayback {
  /** Silences the line at once. `ended` is not called. */
  stop(): void;
}

export interface BrowserVoiceHooks {
  started(): void;
  /** The line is over by itself. `spoke` is false when no sentence could be spoken. */
  ended(spoke: boolean): void;
}

export function speakWithBrowser(
  synth: SynthLike,
  text: string,
  rate: number,
  online: boolean,
  timers: Timers,
  hooks: BrowserVoiceHooks,
  deviceOnly = false,
): BrowserPlayback {
  const sentences = splitSentences(text);
  let voices: VoiceLike[] = [];
  try { voices = synth.getVoices(); } catch { /* speak with the default voice */ }
  const voice = deviceOnly ? pickDeviceVoice(voices) : pickVoice(voices, online);
  if (deviceOnly && !voice) {
    // The default voice may be an online one: a device-only line is then not spoken at all.
    hooks.ended(false);
    return { stop: () => {} };
  }
  let index = 0;
  let stopped = false;
  let spoke = false;
  let guard: unknown = null;

  const clearGuard = (): void => {
    if (guard === null) return;
    timers.clearTimeout(guard);
    guard = null;
  };

  const markSpoken = (): void => {
    if (spoke) return;
    spoke = true;
    hooks.started();
  };

  function next(): void {
    clearGuard();
    if (stopped) return;
    const sentence = sentences[index];
    if (sentence === undefined) {
      stopped = true;
      hooks.ended(spoke);
      return;
    }
    const sinceCancel = timers.now() - (lastCancel.get(synth) ?? Number.NEGATIVE_INFINITY);
    if (sinceCancel < CANCEL_SETTLE_MS) {
      guard = timers.setTimeout(next, CANCEL_SETTLE_MS - sinceCancel);
      return;
    }
    index += 1;
    let settled = false;
    const advance = (): void => {
      if (settled || stopped) return;
      settled = true;
      next();
    };
    guard = timers.setTimeout(() => {
      guard = null;
      if (settled || stopped) return;
      // A stuck utterance blocks the queue behind it: clear it before moving on.
      cancelSpeech(synth, timers);
      advance();
    }, guardMs(sentence, rate));
    try {
      synth.speak({
        text: sentence,
        lang: voice?.lang ?? 'en-US',
        rate,
        voice,
        onstart: () => { if (!settled && !stopped) markSpoken(); },
        onend: () => {
          if (settled || stopped) return;
          markSpoken();
          advance();
        },
        // One sentence failing (a network voice offline, no user gesture yet) must not hang the line.
        onerror: () => { advance(); },
      });
    } catch (err) {
      console.warn('[speech] speechSynthesis refused a sentence', err);
      advance();
    }
  }

  let busy = false;
  try {
    busy = synth.speaking || synth.pending;
  } catch {
    // Treated as idle.
  }
  // Whatever is still queued from before would delay this line.
  if (busy) cancelSpeech(synth, timers);
  next();

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      clearGuard();
      cancelSpeech(synth, timers);
    },
  };
}
