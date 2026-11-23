// The AI client: one entry point for every task. It decides where a call may run (router), tries
// the backends in order with a deadline on each, validates what comes back, falls to the task's
// deterministic rule when no model can answer, and records what really happened.

import { AiUnavailableError } from '@/contracts';
import type { AiClient, AiDeps, AiResult, AiSource, RunOpts, SpeechChunk, TaskIO, TaskName } from '@/contracts';
import { callModel, withDeadline } from './attempt';
import { CLOUD_TOKEN_CAP, HARD_TOKEN_CAP, fitPrompt } from './packer';
import { ModelError, realTimers, shouldTryNextModel, toModelError } from './port';
import type { ModelPort, Timers, TtsChunk } from './port';
import { resolveRoute } from './router';
import type { Route } from './router';
import type { JsonSchema } from './schema';
import { TASKS } from './tasks';
import type { TextTaskName } from './tasks';

/** 'not_responding' = Chrome's availability() did not answer in time. */
type Availability = AvailabilityStatus | 'unsupported' | 'not_responding';

/** How long an availability answer is reused. A model that was ready rarely stops being ready. */
const AVAILABLE_TTL_MS = 30_000;
const NOT_AVAILABLE_TTL_MS = 5_000;
/** The per-call probe must not hold a call up; readiness.ts does the patient 8-second probe. */
const PROBE_TIMEOUT_MS = 1_500;

/** A task spec with its input and output types erased, for the generic run loop. */
interface LooseSpec {
  system: string;
  schema: JsonSchema;
  buildPrompt(input: unknown): string;
  parse(raw: string, input: unknown): unknown;
  rule?(input: unknown): unknown;
  prefilter?(input: unknown): unknown;
}

interface Outcome {
  value: unknown;
  source: AiSource;
  model?: string;
  fellBack: boolean;
}

/** What happened on the way, for telemetry and for the error message when nothing answered. */
interface Trace {
  deviceFailed: boolean;
  lastCloudModel?: string;
  lastError?: ModelError;
}

function concat(chunks: readonly SpeechChunk[]): ArrayBuffer {
  const total = chunks.reduce((sum, chunk) => sum + chunk.data.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(new Uint8Array(chunk.data), offset);
    offset += chunk.data.byteLength;
  }
  return out.buffer;
}

export function createClient(deps: AiDeps, port: ModelPort, timers: Timers = realTimers): AiClient {
  let cached: { value: Availability; at: number } | null = null;
  let probing: Promise<Availability> | null = null;
  let warming: Promise<void> | null = null;

  function record(task: TaskName, started: number, outcome: { source: AiSource; model?: string; fellBack?: boolean; ok: boolean }, endedAt = timers.now()): number {
    const latencyMs = Math.max(0, Math.round(endedAt - started));
    try {
      deps.meter.record({
        t: deps.sessionClock(),
        task,
        source: outcome.source,
        latencyMs,
        ok: outcome.ok,
        ...(outcome.source === 'cloud' && outcome.model ? { model: outcome.model } : {}),
        ...(outcome.fellBack ? { fellBack: true } : {}),
      });
    } catch (err) {
      // Telemetry must never cost the candidate an answer.
      console.warn('[ai] could not record a call', err);
    }
    return latencyMs;
  }

  function availability(fresh = false): Promise<Availability> {
    const now = timers.now();
    if (!fresh && cached && now - cached.at < (cached.value === 'available' ? AVAILABLE_TTL_MS : NOT_AVAILABLE_TTL_MS)) {
      return Promise.resolve(cached.value);
    }
    probing ??= (async (): Promise<Availability> => {
      let value: Availability;
      try {
        value = await withDeadline(port.onDeviceAvailability(), PROBE_TIMEOUT_MS, timers, 'not_responding' as const);
      } catch {
        value = 'unavailable';
      }
      cached = { value, at: timers.now() };
      probing = null;
      return value;
    })();
    return probing;
  }

  async function viaModels(spec: LooseSpec, input: unknown, route: Route, signal: AbortSignal | undefined, trace: Trace): Promise<Outcome | null> {
    let prompt: string | null = null;
    // Built once, and only if some model is actually going to be called.
    const getPrompt = (): string => (prompt ??= fitPrompt(spec.system, spec.buildPrompt(input), route.cloudOnly ? CLOUD_TOKEN_CAP : HARD_TOKEN_CAP));

    const call = async (mode: 'ONLY_ON_DEVICE' | 'PREFER_ON_DEVICE' | 'ONLY_IN_CLOUD', cloudModel: string | null, timeoutMs: number): Promise<Outcome> => {
      // The router already keeps a clamped call on the device. This is the second lock on that door.
      if (route.clamped && mode !== 'ONLY_ON_DEVICE') throw new ModelError('unavailable', 'this call is not allowed to use the cloud');
      const result = await callModel(port, { mode, system: spec.system, prompt: getPrompt(), schema: spec.schema, cloudModel, timeoutMs }, timers, signal);
      let value: unknown;
      try {
        value = spec.parse(result.text, input);
      } catch (err) {
        throw new ModelError('bad_output', err instanceof Error ? err.message : String(err));
      }
      const model = result.source === 'cloud' ? (result.model ?? cloudModel ?? undefined) : undefined;
      return { value, source: result.source, fellBack: result.source === 'cloud' && trace.deviceFailed, ...(model ? { model } : {}) };
    };

    const deviceFailed = (err: unknown): ModelError => {
      const error = toModelError(err);
      trace.lastError = error;
      trace.deviceFailed = true;
      // Ask Chrome again next time instead of trusting a stale "available".
      cached = null;
      return error;
    };

    const deviceOnly = async (): Promise<Outcome | null> => {
      // Not ready means no call at all: in this mode the SDK would start a model download as a
      // side effect, or wait for one, and neither belongs in the middle of an interview.
      if ((await availability()) !== 'available') return null;
      try {
        return await call('ONLY_ON_DEVICE', null, route.deviceTimeoutMs);
      } catch (err) {
        deviceFailed(err);
        return null;
      }
    };

    const walkCloud = async (from: number): Promise<Outcome | null> => {
      for (let i = from; i < route.cloudModels.length; i += 1) {
        if (signal?.aborted) return null;
        const model = route.cloudModels[i];
        if (model === undefined) continue;
        trace.lastCloudModel = model;
        try {
          return await call('ONLY_IN_CLOUD', model, route.cloudTimeoutMs);
        } catch (err) {
          const error = toModelError(err);
          trace.lastError = error;
          if (!shouldTryNextModel(error)) return null;
        }
      }
      return null;
    };

    if (route.order === 'cloud-first') {
      const fromCloud = await walkCloud(0);
      if (fromCloud || route.device === 'none' || signal?.aborted) return fromCloud;
      return deviceOnly();
    }

    if (route.device === 'only') {
      const fromDevice = await deviceOnly();
      if (fromDevice || signal?.aborted) return fromDevice;
      return walkCloud(0);
    }

    let from = 0;
    const first = route.cloudModels[0];
    const state = route.device === 'prefer' ? await availability() : 'unavailable';
    // The SDK asks Chrome the same question before every hybrid call. If Chrome did not answer
    // us, it will not answer the SDK either, so go straight to the cloud instead of waiting twice.
    if (route.device === 'prefer' && first !== undefined && state !== 'not_responding') {
      // Hybrid inference proper: the SDK picks on-device when the model is ready, else the cloud.
      const onDevice = state === 'available';
      try {
        return await call('PREFER_ON_DEVICE', first, onDevice ? route.deviceTimeoutMs : route.cloudTimeoutMs);
      } catch (err) {
        const error = toModelError(err);
        if (error.kind === 'aborted') { trace.lastError = error; return null; }
        // An HTTP status can only come from the cloud leg, whatever we expected.
        if (!onDevice || error.kind === 'http') {
          trace.lastError = error;
          trace.lastCloudModel = first;
          if (!shouldTryNextModel(error)) return null;
          from = 1;
        } else {
          // The SDK does not fall back when an on-device prompt throws or hangs. We do.
          deviceFailed(error);
        }
      }
    }
    return walkCloud(from);
  }

  async function runText<K extends TextTaskName>(task: K, input: TaskIO[K]['in'], opts: RunOpts = {}): Promise<AiResult<TaskIO[K]['out']>> {
    const started = timers.now();
    const spec = TASKS[task] as unknown as LooseSpec | undefined;
    if (!spec) throw new AiUnavailableError(task, `Unknown AI task "${String(task)}".`);
    const finish = (outcome: Outcome): AiResult<TaskIO[K]['out']> => {
      const latencyMs = record(task, started, { ...outcome, ok: true });
      return {
        value: outcome.value as TaskIO[K]['out'], source: outcome.source, latencyMs, task,
        ...(outcome.source === 'cloud' && outcome.model ? { model: outcome.model } : {}),
      };
    };

    try {
      const certain: unknown = spec.prefilter ? spec.prefilter(input) : null;
      if (certain !== null && certain !== undefined) return finish({ value: certain, source: 'rule', fellBack: false });
    } catch {
      // A shortcut that throws is just not taken.
    }

    const trace: Trace = { deviceFailed: false };
    let route: Route | null = null;
    try {
      route = resolveRoute(task, deps.routing(), { online: deps.online(), cloudAllowedForPrivate: deps.cloudAllowedForPrivate() }, opts);
      const outcome = await viaModels(spec, input, route, opts.signal, trace);
      if (outcome) return finish(outcome);
    } catch (err) {
      trace.lastError = toModelError(err);
    }

    if (spec.rule) {
      try {
        return finish({ value: spec.rule(input), source: 'rule', fellBack: false });
      } catch (err) {
        trace.lastError = toModelError(err);
      }
    }

    // Only cloud-only tasks get here: they have no rule to fall back on.
    record(task, started, { source: 'cloud', ok: false, ...(trace.lastCloudModel ? { model: trace.lastCloudModel } : {}) });
    const reason = opts.signal?.aborted ? 'the call was cancelled'
      : !deps.online() ? 'this device is offline'
      : route?.clamped ? 'this call is not allowed to use the cloud'
      : trace.lastError ? trace.lastError.message
      : 'no cloud model is configured';
    throw new AiUnavailableError(task, `${task} is unavailable: ${reason}`);
  }

  /**
   * Cloud voice for one line. Yields audio as it arrives; one telemetry record per line, with the
   * time to first audio (streamed) or to the last byte (whole).
   */
  async function* speak(text: string, rate: number | undefined, opts: RunOpts, measure: 'first-audio' | 'total', stats: { source: AiSource; model?: string; latencyMs: number }): AsyncGenerator<SpeechChunk> {
    const started = timers.now();
    let firstAt: number | null = null;
    let recorded = false;
    let model: string | undefined;
    const note = (ok: boolean): void => {
      if (recorded) return;
      recorded = true;
      const endedAt = measure === 'first-audio' && firstAt !== null ? firstAt : timers.now();
      stats.latencyMs = record('speak', started, { source: stats.source, ok, ...(model ? { model } : {}) }, endedAt);
    };
    const unavailable = (reason: string): AiUnavailableError => {
      note(false);
      return new AiUnavailableError('speak', `The cloud voice is unavailable: ${reason}`);
    };

    const line = text.trim();
    if (!line) throw unavailable('there is nothing to say');
    const route = resolveRoute('speak', deps.routing(), { online: deps.online(), cloudAllowedForPrivate: false }, opts);
    model = route.cloudModels[0];
    stats.model = model;
    if (model === undefined) throw unavailable(!deps.online() ? 'this device is offline' : route.clamped ? 'this call is device-only' : 'no voice model is configured');
    if (opts.signal?.aborted) throw unavailable('the call was cancelled');

    const controller = new AbortController();
    const outer = opts.signal;
    let interrupt: ((error: ModelError) => void) | null = null;
    let cancelTimer: () => void = () => {};
    const onAbort = (): void => {
      controller.abort();
      interrupt?.(new ModelError('aborted', 'the call was cancelled'));
    };
    outer?.addEventListener('abort', onAbort, { once: true });
    let iterator: AsyncIterator<TtsChunk> | null = null;
    try {
      // A slower replay is asked for in words; the voice model follows the direction before the colon.
      const prompt = `${rate !== undefined && rate < 0.95 ? 'Say slowly and clearly' : 'Say calmly'}: ${line}`;
      iterator = port.ttsStream({ text: prompt, model, voice: deps.routing().ttsVoice, timeoutMs: route.cloudTimeoutMs, signal: controller.signal })[Symbol.asyncIterator]();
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
      // Cancelled by the caller after audio had started: the voice worked, so it is not a failed call.
      if (error.kind === 'aborted' && firstAt !== null) note(true);
      throw unavailable(error.message);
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

  async function runSpeak(input: TaskIO['speak']['in'], opts: RunOpts): Promise<AiResult<TaskIO['speak']['out']>> {
    const stats: { source: AiSource; model?: string; latencyMs: number } = { source: 'cloud', latencyMs: 0 };
    const chunks: SpeechChunk[] = [];
    for await (const chunk of speak(input.text, input.rate, opts, 'total', stats)) chunks.push(chunk);
    return {
      value: { audio: concat(chunks), mimeType: chunks[0]?.mimeType ?? 'audio/wav' },
      source: stats.source, latencyMs: stats.latencyMs, task: 'speak',
      ...(stats.source === 'cloud' && stats.model ? { model: stats.model } : {}),
    };
  }

  return {
    run<K extends TaskName>(task: K, input: TaskIO[K]['in'], opts?: RunOpts): Promise<AiResult<TaskIO[K]['out']>> {
      if (task === 'speak') return runSpeak(input as TaskIO['speak']['in'], opts ?? {}) as Promise<AiResult<TaskIO[K]['out']>>;
      return runText(task as TextTaskName, input as TaskIO[TextTaskName]['in'], opts) as Promise<AiResult<TaskIO[K]['out']>>;
    },

    speakStream(text: string, opts?: RunOpts): AsyncIterable<SpeechChunk> {
      return speak(text, undefined, opts ?? {}, 'first-audio', { source: 'cloud', latencyMs: 0 });
    },

    warmUp(): Promise<void> {
      warming ??= (async (): Promise<void> => {
        try {
          if ((await availability(true)) !== 'available') return;
          const timeoutMs = resolveRoute('classifyUtterance', deps.routing(), { online: false, cloudAllowedForPrivate: false }).deviceTimeoutMs;
          // The first call after the model loads is known to fail ("unable to create a session")
          // and succeed right after, so one failure gets one more try. Never the cloud.
          for (let tries = 0; tries < 2; tries += 1) {
            try {
              await callModel(port, { mode: 'ONLY_ON_DEVICE', system: '', prompt: 'Reply with the single word: ok', schema: null, cloudModel: null, timeoutMs }, timers);
              return;
            } catch (err) {
              if (toModelError(err).kind === 'timeout') return;
            }
          }
        } catch {
          // Warm-up is best effort.
        } finally {
          warming = null;
        }
      })();
      return warming;
    },
  };
}
