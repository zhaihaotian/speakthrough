// v0.3, layer 2: Gemini Nano hears a turn's audio (hearTurn, device only; wave 12b: the local speech
// server on this computer first when it is up, `Heard.engine` says which). The assembler starts an
// attempt speculatively at routing.hearing.speculativeAfterMs of silence and aborts it when voice
// resumes; at the close the attempt is reused when no voice came after its clip. Audio never goes
// anywhere but hearTurn with engines ['device'].

import { AiAbortedError, AiMissError } from '@/contracts';
import type { AiSource, TurnLang } from '@/contracts';
import type { SessionCore } from './core';
import { heardFitsDraft } from './turnText';

export interface Heard {
  text: string;
  lang: TurnLang;
  original: string | null;
  source: AiSource;
  /** Wave 12b: which on-device engine heard it (hearTurn's `engine`). Absent = 'nano'. */
  engine?: HeardWith;
}

/** Wave 12b: 'whisper' = the local speech server on this computer, 'nano' = Gemini Nano in Chrome. */
export type HeardWith = 'whisper' | 'nano';

export interface HearingRange {
  fromMs: number;
  toMs: number;
  /** lastVoiceAt() when the range was cut. */
  voiceMs: number;
  /** Chinese holds inside the turn: their audio is the coach's, never heard as part of the turn. */
  gaps?: readonly { fromMs: number; toMs: number }[];
  /**
   * The draft of the same audio. With it, a piece that misses is filled from the draft (the 45 s
   * cap hears in pieces), and a result far shorter than the draft is refused (heardFitsDraft).
   */
  draft?: string;
  /**
   * Wave 9, decision 6: the range is one clip of a long turn, cut where the clip before it ended
   * (`padBefore: false`) or where the next one starts (`padAfter: false`): no padding on that side,
   * so consecutive clips neither overlap nor leave a gap.
   */
  padBefore?: false;
  padAfter?: false;
}

interface Piece {
  fromMs: number;
  toMs: number;
}

/** The padded range minus the gaps, cut into clips of at most `maxClipMs`. */
export function piecesOf(range: HearingRange, padMs: number, maxClipMs: number): Piece[] {
  const from = range.fromMs - (range.padBefore === false ? 0 : padMs);
  const to = Math.max(from + 1, range.toMs + (range.padAfter === false ? 0 : padMs));
  const gaps = [...(range.gaps ?? [])].filter((g) => g.toMs > from && g.fromMs < to).sort((a, b) => a.fromMs - b.fromMs);
  const spans: Piece[] = [];
  let at = from;
  for (const gap of gaps) {
    if (gap.fromMs > at) spans.push({ fromMs: at, toMs: gap.fromMs });
    at = Math.max(at, gap.toMs);
  }
  if (to > at) spans.push({ fromMs: at, toMs: to });
  const pieces: Piece[] = [];
  for (const span of spans) {
    for (let a = span.fromMs; a < span.toMs; a += maxClipMs) pieces.push({ fromMs: a, toMs: Math.min(span.toMs, a + maxClipMs) });
  }
  return pieces;
}

/** The draft's words for one piece, by its share of the time (words have no times of their own). */
function draftSlice(draft: string, pieces: readonly Piece[], index: number): string {
  const words = draft.trim().split(/\s+/).filter(Boolean);
  const total = pieces.reduce((sum, p) => sum + (p.toMs - p.fromMs), 0);
  if (total <= 0 || words.length === 0) return '';
  let before = 0;
  for (let i = 0; i < index; i += 1) before += (pieces[i]?.toMs ?? 0) - (pieces[i]?.fromMs ?? 0);
  const piece = pieces[index];
  const after = before + (piece ? piece.toMs - piece.fromMs : 0);
  return words.slice(Math.round((words.length * before) / total), Math.round((words.length * after) / total)).join(' ');
}

/**
 * One result from the pieces. A piece that missed keeps the pieces that were heard: its words
 * come from the draft. Without a draft, or when nothing was heard, null.
 */
function joinParts(parts: readonly (Heard | null)[], pieces: readonly Piece[], draft: string | null): Heard | null {
  if (draft === null && parts.some((p) => p === null)) return null;
  return joinHeard(parts, parts.map((_, i) => draftSlice(draft ?? '', pieces, i)));
}

/**
 * Consecutive parts of one turn as one result, in order: a part that missed (null) gives its own
 * span's draft (`drafts[i]`), never more. Null when no part was heard.
 */
export function joinHeard(parts: readonly (Heard | null)[], drafts: readonly string[]): Heard | null {
  const heard = parts.filter((p): p is Heard => p !== null);
  if (heard.length === 0) return null;
  const texts: string[] = [];
  const originals: string[] = [];
  parts.forEach((part, i) => {
    const text = part ? part.text : (drafts[i] ?? '').trim();
    if (text !== '') texts.push(text);
    const original = part ? part.original ?? part.text : text;
    if (original !== '') originals.push(original);
  });
  const langs = new Set(heard.map((p) => p.lang));
  const lang: TurnLang = langs.size === 1 ? (heard[0]?.lang ?? 'en') : 'mixed';
  return {
    text: texts.join(' '),
    lang,
    original: lang === 'en' ? null : originals.join(' '),
    source: heard[0]?.source ?? 'on_device',
    // Pieces heard by both engines (the server failed on one): the line names Whisper only when it heard them all.
    engine: heard.every((p) => p.engine === 'whisper') ? 'whisper' : 'nano',
  };
}

export interface HearingAttempt {
  /** lastVoiceAt() when the clip was cut: voice after this makes the attempt stale. */
  readonly voiceMs: number;
  /** When the attempt started (injected clock). */
  readonly startedMs: number;
  readonly speculative: boolean;
  /** null: a miss, a timeout, no clip, or aborted. */
  readonly result: Promise<Heard | null>;
  readonly settled: boolean;
  abort(): void;
}

export interface Hearing {
  /** Hearing can run here: the device takes audio and it has not said otherwise. */
  enabled(): boolean;
  /** Hears the audio between two injected-clock times (padded here, gaps left out), in pieces of at most maxClipMs. */
  start(range: HearingRange, opts: { speculative: boolean; deadlineMs: number }): HearingAttempt;
  /** The Chinese hold's clip (purpose 'zhHold'); null on a miss. */
  hold(clip: Blob, durationMs: number): Promise<Heard | null>;
}

export function createHearing(core: SessionCore, opts: { vocabulary: () => string[] }): Hearing {
  const { deps, timers } = core;
  // An 'unavailable' miss means this machine has no audio model: no more tries this interview.
  let gone = deps.onDeviceAudio !== 'available';

  function enabled(): boolean {
    return !gone && core.alive();
  }

  async function hearOne(
    audio: Blob, durationMs: number, purpose: 'turn' | 'zhHold',
    run: { speculative: boolean; deadlineMs: number; signal: AbortSignal },
  ): Promise<Heard | null> {
    core.privacy('device', 'Hearing', 'your voice (one turn)');
    const result = await core.call('hearTurn', { audio, durationMs, vocabulary: opts.vocabulary(), purpose }, {
      signal: run.signal,
      capMs: run.deadlineMs + 250,
      run: { engines: ['device'], deadlineMs: run.deadlineMs, ...(run.speculative ? { speculative: true } : {}) },
    });
    if (result.ok) {
      const text = typeof result.value.value?.text === 'string' ? result.value.value.text.trim() : '';
      if (text === '') return null;
      const lang = result.value.value.lang;
      return {
        text,
        lang: lang === 'zh' || lang === 'mixed' ? lang : 'en',
        original: typeof result.value.value.original === 'string' && result.value.value.original.trim() !== '' ? result.value.value.original : null,
        source: result.value.source,
        engine: result.value.value.engine === 'whisper' ? 'whisper' : 'nano',
      };
    }
    if (result.reason === 'error' && result.error instanceof AiMissError && result.error.reason === 'unavailable') gone = true;
    else if (result.reason === 'error' && !(result.error instanceof AiAbortedError) && !(result.error instanceof AiMissError)) {
      console.warn('[session] hearing failed', result.error);
    }
    return null;
  }

  function start(range: HearingRange, run: { speculative: boolean; deadlineMs: number }): HearingAttempt {
    const hearing = deps.routing().hearing;
    const controller = new AbortController();
    const startedMs = timers.now();
    let settled = false;
    const pieces = piecesOf(range, hearing.padMs, hearing.maxClipMs);
    const draft = range.draft ?? null;

    async function one(piece: Piece): Promise<Heard | null> {
      const clip = await deps.speech.clip(piece.fromMs, piece.toMs);
      if (!clip || controller.signal.aborted || !core.alive()) return null;
      const left = run.deadlineMs - (timers.now() - startedMs);
      if (left <= 0) return null;
      return hearOne(clip, Math.round(piece.toMs - piece.fromMs), 'turn', { ...run, deadlineMs: left, signal: controller.signal });
    }

    async function all(): Promise<Heard | null> {
      const parts: (Heard | null)[] = [];
      for (const piece of pieces) {
        if (controller.signal.aborted || !core.alive()) return null;
        parts.push(await one(piece));
      }
      const heard = joinParts(parts, pieces, draft);
      if (!heard || controller.signal.aborted) return null;
      // A clip that missed most of the turn: the draft is the better record.
      return draft === null || heardFitsDraft(heard, draft) ? heard : null;
    }

    const result = timers.withTimeout(Promise.resolve().then(all), run.deadlineMs + 300).then((r) => {
      settled = true;
      if (!r.ok) controller.abort();
      return r.ok && !controller.signal.aborted ? r.value : null;
    });
    return {
      voiceMs: range.voiceMs,
      startedMs,
      speculative: run.speculative,
      result,
      get settled() {
        return settled;
      },
      abort() {
        if (!settled) controller.abort();
      },
    };
  }

  async function hold(clip: Blob, durationMs: number): Promise<Heard | null> {
    if (!enabled()) return null;
    const controller = new AbortController();
    return hearOne(clip, durationMs, 'zhHold', {
      speculative: false, deadlineMs: deps.routing().hearing.deadlineMs, signal: controller.signal,
    });
  }

  return { enabled, start, hold };
}
