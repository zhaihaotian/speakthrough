// Cloud voice for one line, streamed so the first audio plays while the rest is generated.
// speakStream records no telemetry (the Speaker records the lines it actually plays); the
// non-streaming run('speak') records one call with the time to the last byte.

import { AiAbortedError, AiUnavailableError } from '@/contracts';
import type { AiDeps, AiSource, RunOpts, SpeechChunk } from '@/contracts';
import { classifyFailure, shortReason } from './cloudChain';
import type { ModelHealth } from './cloudChain';
import { ModelError, toModelError } from './port';
import type { ModelPort, Timers, TtsChunk } from './port';
import { resolveRoute } from './router';

export interface VoiceStats {
  source: AiSource;
  model?: string;
  latencyMs: number;
}

/** Records one 'speak' call; returns the latency it recorded. */
export type RecordSpeak = (started: number, outcome: { source: AiSource; model?: string; ok: boolean }, endedAt: number) => number;

/**
 * `record` null: no telemetry (speakStream). Otherwise one record per line, with the time to the
 * last byte. Throws AiAbortedError when opts.signal aborts, AiUnavailableError for everything else.
 */
export async function* speakLine(
  deps: Pick<AiDeps, 'routing' | 'online'>, port: ModelPort, timers: Timers, health: ModelHealth,
  text: string, opts: RunOpts, record: RecordSpeak | null, stats: VoiceStats,
): AsyncGenerator<SpeechChunk> {
  const started = timers.now();
  let firstAt: number | null = null;
  let recorded = false;
  let model: string | undefined;
  const outer = opts.signal;
  const note = (ok: boolean): void => {
    if (recorded || !record) return;
    recorded = true;
    stats.latencyMs = record(started, { source: stats.source, ok, ...(model ? { model } : {}) }, timers.now());
  };
  const unavailable = (reason: string): AiUnavailableError => {
    note(false);
    return new AiUnavailableError('speak', `The cloud voice is unavailable: ${reason}`);
  };
  const aborted = (): AiAbortedError => {
    // Stopped by the caller after audio had started: the voice worked, so it is not a failed call.
    note(firstAt !== null);
    return new AiAbortedError('speak');
  };

  if (outer?.aborted) throw aborted();
  const line = text.trim();
  if (!line) throw unavailable('there is nothing to say');
  const route = resolveRoute('speak', deps.routing(), { online: deps.online(), cloudAllowedForPrivate: false }, opts);
  model = route.cloudModels[0];
  stats.model = model;
  if (model === undefined) throw unavailable(!deps.online() ? 'this device is offline' : route.clamped ? 'this call is device-only' : 'no voice model is configured');
  // Out of daily quota earlier in this page session: do not spend a round trip to hear it again.
  const out = health.why(model);
  if (out !== null) throw unavailable(out);

  const controller = new AbortController();
  let interrupt: ((error: ModelError) => void) | null = null;
  let cancelTimer: () => void = () => {};
  const onAbort = (): void => {
    controller.abort();
    interrupt?.(new ModelError('aborted', 'the call was cancelled'));
  };
  outer?.addEventListener('abort', onAbort, { once: true });
  let iterator: AsyncIterator<TtsChunk> | null = null;
  try {
    // The voice model reads its input word for word (Gemini 3.8 TTS treats the text strictly as a
    // verbatim transcript), so a direction in front of the line ("Say calmly: ...") is spoken too:
    // the candidate heard "say calmly" before every interviewer line. Send the line and nothing
    // else. A slower replay is made by the player, which stretches the audio at its own pitch.
    iterator = port.ttsStream({ text: line, model, voice: deps.routing().ttsVoice, timeoutMs: route.cloudTimeoutMs, signal: controller.signal })[Symbol.asyncIterator]();
    for (;;) {
      // Cancelled while the listener was busy with the previous chunk.
      if (outer?.aborted) throw new ModelError('aborted', 'the call was cancelled');
      const next = iterator.next();
      // The stream can stall between chunks; the SDK's own timeout only covers its opening.
      const step = await new Promise<IteratorResult<TtsChunk>>((resolve, reject) => {
        interrupt = reject;
        cancelTimer = timers.setTimer(() => {
          controller.abort();
          reject(new ModelError('timeout', `no audio within ${route.cloudTimeoutMs} ms`));
        }, route.cloudTimeoutMs);
        next.then(resolve, reject);
      });
      cancelTimer();
      interrupt = null;
      if (step.done) break;
      if (step.value.data.byteLength === 0) continue;
      if (firstAt === null) {
        firstAt = timers.now();
        stats.source = step.value.source;
      }
      yield { data: step.value.data, mimeType: step.value.mimeType };
    }
    if (firstAt === null) throw new ModelError('blocked', 'the voice model returned no audio');
    note(true);
  } catch (err) {
    const error = toModelError(err);
    if (outer?.aborted) throw aborted();
    const reason = shortReason(error);
    console.warn(`[ai] speak ${model} ${reason}`);
    health.note(model, classifyFailure(error), reason);
    throw unavailable(reason);
  } finally {
    cancelTimer();
    interrupt = null;
    outer?.removeEventListener('abort', onAbort);
    // Reached without a record when the listener stopped early (the candidate started talking).
    note(firstAt !== null);
    // Ends the network stream in that case; harmless once it has finished.
    controller.abort();
    try {
      void Promise.resolve(iterator?.return?.()).catch(() => {});
    } catch {
      // A stream that cannot be closed has nothing left for us to release.
    }
  }
}
