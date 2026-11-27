// Live captions from the interview's speech engine. While a turn or a Chinese hold is open, its
// growing audio is heard again about every CAPTION_EVERY_MS, only when new voice arrived since the
// last caption, with one call in flight. Once the open tail passes FREEZE_AFTER_MS it is frozen at a
// pause in its second half (at a short gap between words, or at the clip cap, when there is none):
// that part's text is kept and later captions hear only what came after it. When the voice ends a
// caption is made at once; the caption that covers the last voiced moment is the final text, and the
// close hears only a tail that no caption covered.

import type { AiSource, SpeechEngine, TurnLang } from '@/contracts';
import type { SessionCore } from './core';
import type { Hearing, HearOutcome } from './hearing';
import { joinText } from './turnText';

export const CAPTION_EVERY_MS: Record<SpeechEngine, number> = { whisper: 1000, nano: 1750 };
export const FREEZE_AFTER_MS: Record<SpeechEngine, number> = { whisper: 25_000, nano: 12_000 };
/** Voice quiet this long marks a pause, a clean place to freeze. */
export const PAUSE_MS = 250;
/** Voice quiet this long (one poll) is a gap between words: a cut there splits no word. */
export const GAP_MS = 100;
/** How often the owner calls poll(); the clip cap is checked one poll ahead. */
export const POLL_MS = 100;

export type FinalText =
  | { ok: true; text: string; lang: TurnLang; source: AiSource | null; engine: SpeechEngine }
  | { ok: false; error: string };

export interface CaptionerInit {
  purpose: 'turn' | 'zhHold';
  /** Injected-clock time the stretch starts at. */
  startMs: number;
  /** Pad the audio before startMs (a turn); a hold starts exactly at its key press. */
  padStart: boolean;
  /** The last voiced moment that belongs to this stretch. */
  voicedAt(): number;
  vocabulary: string[];
  /** The shown text changed. */
  onCaption(text: string): void;
}

export interface Captioner {
  /** One poll, every POLL_MS: freezes a long tail, captions when due. */
  poll(): void;
  /** The VAD said the voice ended: caption now (or as soon as the call in flight settles). */
  voiceEnded(): void;
  /** A Chinese hold starts inside the turn: the tail up to `atMs` is frozen, nothing is heard until resumeAt. */
  holdAt(atMs: number): void;
  /** The hold ended at `atMs`: the tail starts again there. */
  resumeAt(atMs: number): void;
  /** The text shown now: the frozen parts and the tail's latest caption. */
  readonly text: string;
  /** No caption is still due for audio up to `voicedMs`: the text is not stale. */
  covers(voicedMs: number): boolean;
  /** The final text for audio up to `lastVoiceMs`; the captioner stops. Never rejects. */
  close(lastVoiceMs: number): Promise<FinalText>;
  dispose(): void;
}

interface Part {
  text: string;
  lang: TurnLang;
  source: AiSource | null;
}

interface Flight {
  kind: 'caption' | 'freeze';
  /** voicedAt() when its clip was cut. */
  voiceMs: number;
  toMs: number;
  controller: AbortController;
  done: Promise<void>;
}

function langOf(parts: readonly Part[]): TurnLang {
  const langs = new Set(parts.filter((p) => p.text !== '').map((p) => p.lang));
  if (langs.size === 0 || (langs.size === 1 && langs.has('en'))) return 'en';
  return langs.size === 1 && langs.has('zh') ? 'zh' : 'mixed';
}

export function createCaptioner(core: SessionCore, hearing: Hearing, init: CaptionerInit): Captioner {
  const { timers } = core;
  const engine = hearing.engine;
  const every = CAPTION_EVERY_MS[engine];
  const freezeAfter = FREEZE_AFTER_MS[engine];
  const padMs = (): number => core.deps.routing().hearing.padMs;
  const maxClipMs = (): number => core.deps.routing().hearing.maxClipMs;

  const parts: Part[] = [];
  /** Where the frozen parts end, padding included. */
  let cutMs = init.startMs - (init.padStart ? padMs() : 0);
  /** A Chinese hold ended here: the tail never starts before it. */
  let floorMs = Number.NEGATIVE_INFINITY;
  let tail: (Part & { voiceMs: number }) | null = null;
  let flight: Flight | null = null;
  let lastStartMs = Number.NEGATIVE_INFINITY;
  let pauseCut: number | null = null;
  let gapCut: number | null = null;
  let held = false;
  /** The tail before a hold, still to freeze once the freeze in flight lands. */
  let holdCut: { fromMs: number; toMs: number } | null = null;
  /** Caption at once when the call in flight settles: the voice ended, or a part was just frozen. */
  let again = false;
  let failure: string | null = null;
  let closing = false;
  let disposed = false;
  let shown = '';
  const closeController = new AbortController();

  const tailStart = (): number => Math.max(cutMs, floorMs);

  function show(): void {
    const text = joinText([...parts.map((p) => p.text), tail?.text ?? '']);
    if (text === shown) return;
    shown = text;
    init.onCaption(text);
  }

  function launch(
    kind: Flight['kind'], fromMs: number, toMs: number,
    onHeard: (outcome: Exclude<HearOutcome, { kind: 'aborted' }>, voiceMs: number) => void,
  ): void {
    const controller = new AbortController();
    const voiceMs = init.voicedAt();
    lastStartMs = timers.now();
    const f: Flight = { kind, voiceMs, toMs, controller, done: Promise.resolve() };
    flight = f;
    f.done = hearing.hear({
      fromMs, toMs, purpose: init.purpose, caption: kind === 'caption', vocabulary: init.vocabulary, signal: controller.signal,
    }).then((outcome) => {
      if (flight === f) flight = null;
      if (disposed || outcome.kind === 'aborted') return;
      onHeard(outcome, voiceMs);
      afterFlight();
    });
  }

  function caption(): void {
    const from = tailStart();
    launch('caption', from, Math.min(init.voicedAt() + padMs(), from + maxClipMs()), (outcome, voiceMs) => {
      // A failed caption keeps the last one on show: the next caption tries again.
      if (outcome.kind !== 'heard') return;
      tail = { text: outcome.heard.text, lang: outcome.heard.lang, source: outcome.heard.source, voiceMs };
      show();
    });
  }

  function freeze(fromMs: number, toMs: number): void {
    // A caption in flight hears audio the freeze now holds: it is superseded.
    if (flight?.kind === 'caption') {
      flight.controller.abort();
      flight = null;
    }
    launch('freeze', fromMs, toMs, (outcome) => {
      if (outcome.kind === 'failed') {
        failure = outcome.error;
        return;
      }
      parts.push({ text: outcome.heard.text, lang: outcome.heard.lang, source: outcome.heard.source });
      cutMs = Math.max(cutMs, toMs);
      tail = null;
      pauseCut = null;
      gapCut = null;
      again = true;
      show();
      const before = holdCut;
      holdCut = null;
      if (before && before.toMs > before.fromMs) freeze(before.fromMs, before.toMs);
    });
  }

  /** A caption when there is voice no caption has heard (`force`: without waiting for the interval). */
  function captionIfNew(force: boolean): void {
    if (flight || held || failure || closing || disposed) return;
    const voiced = init.voicedAt();
    if (voiced <= tailStart() || (tail && voiced <= tail.voiceMs)) return;
    if (!force && timers.now() - lastStartMs < every) return;
    caption();
  }

  function afterFlight(): void {
    if (flight || held || failure || closing || disposed) return;
    const now = again;
    again = false;
    captionIfNew(now);
  }

  function notePause(voiced: number, now: number): void {
    if (voiced <= tailStart() || now - voiced < GAP_MS) return;
    const cut = Math.min(now, voiced + padMs());
    gapCut = cut;
    if (now - voiced >= PAUSE_MS) pauseCut = cut;
  }

  /** Where to freeze now, or null: a long tail at a pause in its second half, or the clip cap. */
  function freezePoint(voiced: number, now: number): number | null {
    const from = tailStart();
    if (flight?.kind === 'freeze' || voiced <= from) return null;
    const usable = (at: number | null, span: number): at is number => at !== null && at >= from + span / 2 && at <= now;
    if (voiced + padMs() - from >= freezeAfter && usable(pauseCut, freezeAfter)) return pauseCut;
    const cap = maxClipMs();
    if (now + padMs() + POLL_MS < from + cap) return null;
    if (usable(pauseCut, cap)) return pauseCut;
    return usable(gapCut, cap) ? gapCut : now;
  }

  function dispose(): void {
    disposed = true;
    flight?.controller.abort();
    flight = null;
    closeController.abort();
  }

  return {
    poll() {
      if (failure || closing || disposed) return;
      const now = timers.now();
      const voiced = init.voicedAt();
      notePause(voiced, now);
      if (held) return;
      const at = freezePoint(voiced, now);
      if (at !== null) freeze(tailStart(), at);
      else captionIfNew(false);
    },
    voiceEnded() {
      if (flight) again = true;
      else captionIfNew(true);
    },
    holdAt(atMs) {
      held = true;
      const voiced = init.voicedAt();
      if (failure || closing || disposed || voiced <= tailStart()) return;
      const toMs = Math.min(atMs, voiced + padMs());
      if (flight?.kind === 'freeze') holdCut = { fromMs: flight.toMs, toMs };
      else freeze(tailStart(), toMs);
    },
    resumeAt(atMs) {
      held = false;
      floorMs = Math.max(floorMs, atMs);
      pauseCut = null;
      gapCut = null;
    },
    get text() {
      return shown;
    },
    covers(voicedMs) {
      if (failure) return true;
      if (flight) return false;
      return voicedMs <= tailStart() || (tail !== null && tail.voiceMs >= voicedMs);
    },
    async close(lastVoiceMs) {
      closing = true;
      while (flight?.kind === 'freeze') await flight.done;
      if (flight) {
        if (flight.voiceMs >= lastVoiceMs) await flight.done;
        else {
          flight.controller.abort();
          flight = null;
        }
      }
      if (failure) {
        dispose();
        return { ok: false, error: failure };
      }
      let last: Part | null = null;
      const from = tailStart();
      if (lastVoiceMs > from) {
        if (tail && tail.voiceMs >= lastVoiceMs) last = tail;
        else {
          const outcome = await hearing.hear({
            fromMs: from, toMs: Math.min(lastVoiceMs + padMs(), from + maxClipMs()), purpose: init.purpose, caption: false,
            vocabulary: init.vocabulary, signal: closeController.signal,
          });
          if (outcome.kind === 'failed') {
            dispose();
            return { ok: false, error: outcome.error };
          }
          if (outcome.kind === 'heard') last = outcome.heard;
        }
      }
      dispose();
      const all = last ? [...parts, last] : parts;
      return {
        ok: true, text: joinText(all.map((p) => p.text)), lang: langOf(all), source: all.find((p) => p.source !== null)?.source ?? null, engine,
      };
    },
    dispose,
  };
}
