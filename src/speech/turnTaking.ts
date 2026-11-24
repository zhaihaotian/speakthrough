// Turn-taking: turns the recogniser's stream of interim and final segments into whole thoughts.
// Pure logic: time and timers are injected, nothing here touches the browser.
//
// A recogniser final is not the end of a thought: Chrome finalises a segment at every short
// breath. Segments are merged until the speaker has been quiet for `pauseMs`, and only then does
// `final` fire, so the interviewer never answers mid-sentence.
//
// v0.3: Chrome never finalises the last sentence by silence (measured), so an interim guess that
// has not changed for `promoteMs` is promoted to a segment and emitted without restarting the
// recogniser. The caller remembers which recogniser results were promoted so their late finals do
// not say the same words again (stt.ts).

import type { FinalUtterance } from '@/contracts';
import type { Timers } from './env';

export interface TurnTakingConfig {
  /** Silence that ends a thought. */
  pauseMs: number;
  /** After a recogniser final, the least time to keep waiting for more words. */
  settleMs: number;
  /** An interim guess unchanged this long is promoted to a segment (shorter than the session's 1.2 s close). */
  promoteMs: number;
  /** Longest stretch of speech kept as one utterance. */
  maxMs: number;
}

export const TURN_DEFAULTS: TurnTakingConfig = {
  pauseMs: 1000,
  settleMs: 300,
  promoteMs: 800,
  maxMs: 45_000,
};

export interface TurnTakingHandlers {
  /** Everything heard in the current utterance so far. '' clears the caption. */
  interim(text: string): void;
  final(utterance: FinalUtterance): void;
  speechStart(): void;
  /**
   * The words of the current interim guess became part of the utterance (promoted). Called
   * synchronously, before they are emitted: the caller marks those recogniser results as already
   * said, so their late finals add only words beyond them.
   */
  promoted?(): void;
}

export interface TurnTaking {
  /** The recogniser's current guess for the words being spoken (replaces the previous guess). */
  interim(text: string): void;
  /** A segment the recogniser has finalised. It replaces the current interim guess. */
  segment(text: string, confidence: number): void;
  /** The recogniser session is over: keep the words it was still showing, they will never be finalised. */
  sessionEnded(): void;
  /** Emit what has been heard so far right now (pause or stop). */
  flush(): void;
  /** Drop everything without emitting a final. */
  reset(): void;
  /** True between the first word of an utterance and its final. */
  readonly active: boolean;
}

interface Part {
  text: string;
  confidence: number;
  words: number;
}

let utteranceSeq = 0;
const defaultId = (): string => `utt-${++utteranceSeq}`;

const clean = (text: string): string => text.replace(/\s+/g, ' ').trim();
const wordCount = (text: string): number => (text ? text.split(' ').length : 0);

export function createTurnTaking(
  handlers: TurnTakingHandlers,
  timers: Timers,
  config: Partial<TurnTakingConfig> = {},
  newId: () => string = defaultId,
): TurnTaking {
  const cfg: TurnTakingConfig = { ...TURN_DEFAULTS, ...config };

  let parts: Part[] = [];
  let interim = '';
  let active = false;
  let startedAt = 0;
  /** Last time the words changed: the best evidence of when the speaker was last talking. */
  let lastVoiceAt = 0;
  let lastSegmentAt: number | null = null;
  let flushOnSegment = false;
  let pauseTimer: unknown = null;
  let maxTimer: unknown = null;
  let caption = '';

  function clearTimers(): void {
    if (pauseTimer !== null) { timers.clearTimeout(pauseTimer); pauseTimer = null; }
    if (maxTimer !== null) { timers.clearTimeout(maxTimer); maxTimer = null; }
  }

  function clearUtterance(): void {
    clearTimers();
    parts = [];
    interim = '';
    active = false;
    lastSegmentAt = null;
    flushOnSegment = false;
  }

  function publish(): void {
    const next = clean([...parts.map((p) => p.text), interim].join(' '));
    if (next === caption) return;
    caption = next;
    handlers.interim(next);
  }

  /** Opens an utterance if none is open. True when this call opened it. */
  function begin(): boolean {
    if (active) return false;
    active = true;
    startedAt = timers.now();
    lastVoiceAt = startedAt;
    maxTimer = timers.setTimeout(onMax, cfg.maxMs);
    return true;
  }

  function armPause(): void {
    if (pauseTimer !== null) { timers.clearTimeout(pauseTimer); pauseTimer = null; }
    if (!active) return;
    let due = lastVoiceAt + (interim ? cfg.promoteMs : cfg.pauseMs);
    // A final often arrives late into a pause. Leave a moment for the next words to show up, or
    // one thought would be cut in two whenever the recogniser lags.
    if (lastSegmentAt !== null) due = Math.max(due, lastSegmentAt + cfg.settleMs);
    pauseTimer = timers.setTimeout(onPause, Math.max(0, due - timers.now()));
  }

  function promoteInterim(): void {
    if (!interim) return;
    parts.push({ text: interim, confidence: 0, words: wordCount(interim) });
    interim = '';
    handlers.promoted?.();
  }

  /** Emits the merged finals. With `carryInterim` the words still being spoken open the next utterance. */
  function emit(carryInterim: boolean): void {
    const text = clean(parts.map((p) => p.text).join(' '));
    let weighted = 0;
    let weight = 0;
    for (const p of parts) {
      // 0 means "the recogniser reported none"; it must not drag the average down.
      if (p.confidence > 0) { weighted += Math.min(1, p.confidence) * p.words; weight += p.words; }
    }
    const utterance: FinalUtterance = {
      id: newId(),
      text,
      confidence: weight > 0 ? weighted / weight : 0,
      startedAt,
      endedAt: Math.max(startedAt, lastVoiceAt),
    };
    const carry = carryInterim ? interim : '';
    const voiceAt = lastVoiceAt;
    // State is reset before the handler runs: a handler may call back into pause() or stop().
    clearUtterance();
    if (carry) {
      // The speaker never stopped, so this is not announced as a new speechStart.
      interim = carry;
      begin();
      lastVoiceAt = voiceAt;
      armPause();
    }
    if (text) handlers.final(utterance);
    publish();
  }

  function onPause(): void {
    pauseTimer = null;
    if (!active) return;
    // No stall abort (v0.3): the recogniser keeps running; its late final is de-duplicated upstream.
    promoteInterim();
    emit(false);
  }

  function onMax(): void {
    maxTimer = null;
    if (!active) return;
    // Only finalised words can be flushed mid-speech: the recogniser will still finalise the
    // interim ones, and emitting them now would say them twice.
    if (parts.length > 0) emit(true);
    else flushOnSegment = true;
  }

  return {
    get active() { return active; },

    interim(text) {
      const next = clean(text);
      if (next === interim) return;
      interim = next;
      let opened = false;
      if (next) {
        opened = begin();
        lastVoiceAt = timers.now();
      } else if (parts.length === 0) {
        // The recogniser took its guess back (a noise it first heard as a word).
        clearUtterance();
      }
      // Handlers run only after the state is complete: they may flush or reset from inside.
      if (opened) handlers.speechStart();
      publish();
      armPause();
    },

    segment(text, confidence) {
      const next = clean(text);
      const shown = wordCount(interim);
      interim = '';
      if (!next) {
        if (parts.length === 0) clearUtterance();
        publish();
        armPause();
        return;
      }
      const opened = begin();
      const now = timers.now();
      // A final that only confirms the words already shown is not new speech: the pause is
      // measured from the last time the words changed, which keeps the reply fast.
      if (shown === 0 || wordCount(next) > shown) lastVoiceAt = now;
      lastSegmentAt = now;
      parts.push({ text: next, confidence: Number.isFinite(confidence) ? Math.max(0, confidence) : 0, words: wordCount(next) });
      if (opened) handlers.speechStart();
      if (!active) {
        // A handler flushed or reset from inside speechStart.
        publish();
        return;
      }
      if (flushOnSegment) {
        emit(false);
        return;
      }
      publish();
      armPause();
    },

    sessionEnded() {
      if (!interim) return;
      promoteInterim();
      armPause();
    },

    flush() {
      if (!active) return;
      promoteInterim();
      emit(false);
    },

    reset() {
      clearUtterance();
      publish();
    },
  };
}
