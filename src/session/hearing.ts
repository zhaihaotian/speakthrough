// v0.3, layer 2: Gemini Nano hears a turn's audio (hearTurn, device only). The assembler starts an
// attempt speculatively at routing.hearing.speculativeAfterMs of silence and aborts it when voice
// resumes; at the close the attempt is reused when no voice came after its clip. Audio never goes
// anywhere but hearTurn with engines ['device'].

import { AiAbortedError, AiMissError } from '@/contracts';
import type { AiSource, TurnLang } from '@/contracts';
import type { SessionCore } from './core';

export interface Heard {
  text: string;
  lang: TurnLang;
  original: string | null;
  source: AiSource;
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
  /** Hears the audio between two injected-clock times (padded here), in pieces of at most maxClipMs. */
  start(range: { fromMs: number; toMs: number; voiceMs: number }, opts: { speculative: boolean; deadlineMs: number }): HearingAttempt;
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
      };
    }
    if (result.reason === 'error' && result.error instanceof AiMissError && result.error.reason === 'unavailable') gone = true;
    else if (result.reason === 'error' && !(result.error instanceof AiAbortedError) && !(result.error instanceof AiMissError)) {
      console.warn('[session] hearing failed', result.error);
    }
    return null;
  }

  function start(
    range: { fromMs: number; toMs: number; voiceMs: number },
    run: { speculative: boolean; deadlineMs: number },
  ): HearingAttempt {
    const hearing = deps.routing().hearing;
    const controller = new AbortController();
    const startedMs = timers.now();
    let settled = false;
    const from = range.fromMs - hearing.padMs;
    const to = Math.max(from + 1, range.toMs + hearing.padMs);

    async function all(): Promise<Heard | null> {
      const parts: Heard[] = [];
      for (let a = from; a < to; a += hearing.maxClipMs) {
        const b = Math.min(to, a + hearing.maxClipMs);
        const clip = await deps.speech.clip(a, b);
        if (!clip || controller.signal.aborted || !core.alive()) return null;
        const left = run.deadlineMs - (timers.now() - startedMs);
        if (left <= 0) return null;
        const part = await hearOne(clip, Math.round(b - a), 'turn', { ...run, deadlineMs: left, signal: controller.signal });
        if (!part) return null;
        parts.push(part);
      }
      if (parts.length === 0) return null;
      const langs = new Set(parts.map((p) => p.lang));
      const lang: TurnLang = langs.size === 1 ? (parts[0]?.lang ?? 'en') : 'mixed';
      const originals = parts.map((p) => p.original ?? p.text);
      return {
        text: parts.map((p) => p.text).join(' '),
        lang,
        original: lang === 'en' ? null : originals.join(' '),
        source: parts[0]?.source ?? 'on_device',
      };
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
