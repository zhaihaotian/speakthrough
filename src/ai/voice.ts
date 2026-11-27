// The interviewer's voice: Gemini TTS for one line, streamed so the first audio plays while the
// rest is generated. No telemetry here: the Speaker records the lines it actually plays.

import { AiAbortedError, AiUnavailableError } from '@/contracts';
import type { AiDeps, RunOpts, SpeechChunk } from '@/contracts';
import { classifyFailure, shortReason } from './cloudRun';
import type { ModelHealth } from './cloudRun';
import { ModelError, toModelError } from './port';
import type { ModelPort, Timers, TtsChunk } from './port';
import { cloudRoute } from './router';

/** Throws AiAbortedError when opts.signal aborts, AiUnavailableError for everything else. */
export async function* speakLine(
  deps: Pick<AiDeps, 'routing' | 'online'>, port: ModelPort, timers: Timers, health: ModelHealth,
  text: string, opts: RunOpts,
): AsyncGenerator<SpeechChunk> {
  let gotAudio = false;
  const outer = opts.signal;
  const unavailable = (reason: string): AiUnavailableError => new AiUnavailableError('speak', `The cloud voice is unavailable: ${reason}`);

  if (outer?.aborted) throw new AiAbortedError('speak');
  const line = text.trim();
  if (!line) throw unavailable('there is nothing to say');
  if (!deps.online()) throw unavailable('this device is offline');
  const route = cloudRoute('speak', deps.routing());
  const { model } = route;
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
    iterator = port.ttsStream({ text: line, model, voice: deps.routing().ttsVoice, timeoutMs: route.timeoutMs, signal: controller.signal })[Symbol.asyncIterator]();
    for (;;) {
      // Cancelled while the listener was busy with the previous chunk.
      if (outer?.aborted) throw new ModelError('aborted', 'the call was cancelled');
      const next = iterator.next();
      // The stream can stall between chunks; the SDK's own timeout only covers its opening.
      const step = await new Promise<IteratorResult<TtsChunk>>((resolve, reject) => {
        interrupt = reject;
        cancelTimer = timers.setTimer(() => {
          controller.abort();
          reject(new ModelError('timeout', `no audio within ${route.timeoutMs} ms`));
        }, route.timeoutMs);
        next.then(resolve, reject);
      });
      cancelTimer();
      interrupt = null;
      if (step.done) break;
      if (step.value.data.byteLength === 0) continue;
      if (step.value.source !== 'cloud') throw new ModelError('unknown', 'the voice did not come from the cloud');
      gotAudio = true;
      yield { data: step.value.data, mimeType: step.value.mimeType };
    }
    if (!gotAudio) throw new ModelError('blocked', 'the voice model returned no audio');
  } catch (err) {
    const error = toModelError(err);
    if (outer?.aborted) throw new AiAbortedError('speak');
    const reason = shortReason(error);
    console.warn(`[ai] speak ${model} ${reason}`);
    health.note(model, classifyFailure(error), reason);
    throw unavailable(reason);
  } finally {
    cancelTimer();
    interrupt = null;
    outer?.removeEventListener('abort', onAbort);
    // Ends the network stream when the listener stopped early; harmless once it has finished.
    controller.abort();
    try {
      void Promise.resolve(iterator?.return?.()).catch(() => {});
    } catch {
      // A stream that cannot be closed has nothing left for us to release.
    }
  }
}
