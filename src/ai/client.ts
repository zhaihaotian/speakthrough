// The AI client: one entry point for every task. Each task runs on its one engine (router.ts): a
// cloud task on its one model, retried as the same request when the cloud is busy (cloudRun.ts); a
// device task on Gemini Nano through Firebase AI Logic (ONLY_ON_DEVICE); hearTurn on the speech
// engine its call names (direct.ts). It validates what comes back, records what really happened,
// and rejects when that engine did not answer: nothing else is asked instead.

import { AiAbortedError, AiUnavailableError } from '@/contracts';
import type { AiClient, AiDeps, AiResult, AiSource, HearingNotes, RunOpts, RunTaskName, SpeechChunk, TaskIO, TaskName } from '@/contracts';
import { callModel, withDeadline } from './attempt';
import { createDirectRunner } from './direct';
import { browserDeviceModel, createDeviceSessions } from './deviceSession';
import type { DeviceModel } from './deviceSession';
import { CloudRun, ModelHealth, retryPolicy } from './cloudRun';
import { createDeviceQueue } from './deviceQueue';
import { CLOUD_TOKEN_CAP, HARD_TOKEN_CAP, fitPrompt } from './packer';
import { ModelError, realTimers, toModelError } from './port';
import type { ModelPort, Timers } from './port';
import { deviceRoute, resolveRoute } from './router';
import type { CloudRoute } from './router';
import type { JsonSchema } from './schema';
import type { SpeechServer } from './speechServer';
import { TASKS } from './tasks';
import type { TextTaskName } from './tasks';
import { speakLine } from './voice';

/** A device task that could not start within this long would arrive too late to help. */
export const BACKGROUND_MAX_WAIT_MS = 10_000;

/** 'not_responding' = Chrome's availability() did not answer in time. */
type Availability = AvailabilityStatus | 'unsupported' | 'not_responding';

/** How long an availability answer is reused. A model that was ready rarely stops being ready. */
const AVAILABLE_TTL_MS = 30_000;
const NOT_AVAILABLE_TTL_MS = 5_000;
/** The per-call probe must not hold a call up; readiness.ts does the patient 8-second probe. */
const PROBE_TIMEOUT_MS = 1_500;

/** A task spec with its input and output types erased, for the generic run path. */
interface LooseSpec {
  system: string;
  schema: JsonSchema;
  buildPrompt(input: unknown): string;
  parse(raw: string, input: unknown): unknown;
}

function parsed(spec: LooseSpec, raw: string, input: unknown): unknown {
  try {
    return spec.parse(raw, input);
  } catch (err) {
    throw new ModelError('bad_output', err instanceof Error ? err.message : String(err));
  }
}

/**
 * `device` is Chrome's LanguageModel for the Nano speech engine; null when this browser has none.
 * Tests pass a fake. `speechServer`: the local Whisper server; null = none.
 */
export function createClient(
  deps: AiDeps, port: ModelPort, timers: Timers = realTimers, device: DeviceModel | null = browserDeviceModel(),
  speechServer: SpeechServer | null = null,
): AiClient {
  let cached: { value: Availability; at: number } | null = null;
  let probing: Promise<Availability> | null = null;
  let warming: Promise<void> | null = null;
  // Gemini Nano answers one prompt at a time; this decides whose turn it is.
  const queue = createDeviceQueue(timers);
  // Models out of daily quota (or gone) fail at once for the rest of this page session.
  const health = new ModelHealth();
  const direct = createDirectRunner({
    deps, device: createDeviceSessions(device), queue, timers, speechServer,
    record(call) {
      try {
        deps.meter.record({
          t: deps.sessionClock(), task: 'hearTurn', source: 'on_device', latencyMs: call.latencyMs, ok: call.ok,
          ...(call.speculative ? { speculative: true } : {}),
          ...(call.discarded ? { discarded: true } : {}),
        });
      } catch (err) {
        console.warn('[ai] could not record a call', err);
      }
    },
  });

  function record(task: TaskName, started: number, outcome: { source: AiSource; model?: string; ok: boolean }): number {
    const latencyMs = Math.max(0, Math.round(timers.now() - started));
    try {
      deps.meter.record({
        t: deps.sessionClock(), task, source: outcome.source, latencyMs, ok: outcome.ok,
        ...(outcome.model ? { model: outcome.model } : {}),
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

  /** Gemini Nano, ONLY_ON_DEVICE, at background priority: it gives way to hearing and is dropped when too late. */
  async function onDevice(spec: LooseSpec, input: unknown, timeoutMs: number, opts: RunOpts): Promise<unknown> {
    // Not ready means no call at all: in this mode the SDK would start a model download as a side
    // effect, or wait for one, and neither belongs in the middle of an interview.
    const state = await availability();
    if (state !== 'available') throw new ModelError('unavailable', `Gemini Nano is ${state === 'not_responding' ? 'not responding' : state} here`);
    const request = {
      mode: 'ONLY_ON_DEVICE', system: spec.system, prompt: fitPrompt(spec.system, spec.buildPrompt(input), HARD_TOKEN_CAP),
      schema: spec.schema, cloudModel: null, timeoutMs,
    } as const;
    try {
      const result = await queue.run((slot) => callModel(port, request, timers, slot), {
        priority: 'background', ...(opts.signal ? { signal: opts.signal } : {}), maxWaitMs: BACKGROUND_MAX_WAIT_MS,
      });
      if (result.source !== 'on_device') throw new ModelError('unknown', 'an on-device call did not run on the device');
      return parsed(spec, result.text, input);
    } catch (err) {
      const error = toModelError(err);
      // Ask Chrome again next time: a stale "available" is not trusted.
      if (error.kind !== 'aborted' && error.kind !== 'busy' && error.kind !== 'bad_output') cached = null;
      throw error;
    }
  }

  /** Cloud Gemini, ONLY_IN_CLOUD, on the task's one model; a busy or slow answer is retried as the same request. */
  function inCloud(task: TextTaskName, spec: LooseSpec, input: unknown, route: CloudRoute, opts: RunOpts): Promise<unknown> {
    if (!deps.online()) return Promise.reject(new ModelError('network', 'this device is offline'));
    const prompt = fitPrompt(spec.system, spec.buildPrompt(input), CLOUD_TOKEN_CAP);
    const run = new CloudRun(task, retryPolicy(route.patience, route.timeoutMs), health, timers, opts.onAttempt);
    return run.run(route.model, async (timeoutMs) => {
      const result = await callModel(port, {
        mode: 'ONLY_IN_CLOUD', system: spec.system, prompt, schema: spec.schema, cloudModel: route.model, timeoutMs,
      }, timers, opts.signal);
      if (result.source !== 'cloud') throw new ModelError('unknown', 'a cloud-only call did not come from the cloud');
      return parsed(spec, result.text, input);
    }, opts.signal);
  }

  async function runText<K extends TextTaskName>(task: K, input: TaskIO[K]['in'], opts: RunOpts = {}): Promise<AiResult<TaskIO[K]['out']>> {
    const started = timers.now();
    const spec = TASKS[task] as unknown as LooseSpec | undefined;
    if (!spec) throw new AiUnavailableError(task, `Unknown AI task "${String(task)}".`);
    const route = resolveRoute(task, deps.routing());
    if (route.where === 'speech') throw new AiUnavailableError(task, `${task} is not a text task`);
    const source: AiSource = route.where === 'cloud' ? 'cloud' : 'on_device';
    const model = route.where === 'cloud' ? route.model : undefined;
    try {
      const value = route.where === 'cloud'
        ? await inCloud(task, spec, input, route, opts)
        : await onDevice(spec, input, route.timeoutMs, opts);
      const latencyMs = record(task, started, { source, ...(model ? { model } : {}), ok: true });
      return { value: value as TaskIO[K]['out'], source, latencyMs, task, ...(model ? { model } : {}) };
    } catch (err) {
      record(task, started, { source, ...(model ? { model } : {}), ok: false });
      // The caller stopped it: not a failure.
      if (opts.signal?.aborted) throw new AiAbortedError(task);
      throw new AiUnavailableError(task, `${task} is unavailable: ${toModelError(err).message}`);
    }
  }

  return {
    run<K extends RunTaskName>(task: K, input: TaskIO[K]['in'], opts?: RunOpts): Promise<AiResult<TaskIO[K]['out']>> {
      if (task === 'hearTurn') return direct.run(input as TaskIO['hearTurn']['in'], opts) as Promise<AiResult<TaskIO[K]['out']>>;
      return runText(task as TextTaskName, input as TaskIO[TextTaskName]['in'], opts) as Promise<AiResult<TaskIO[K]['out']>>;
    },

    speakStream(text: string, opts?: RunOpts): AsyncIterable<SpeechChunk> {
      // No telemetry here: the Speaker records the lines it actually plays.
      return speakLine(deps, port, timers, health, text, opts ?? {});
    },

    prepareInterview(notes: HearingNotes): Promise<void> {
      return direct.prepareInterview(notes);
    },

    warmUp(): Promise<void> {
      warming ??= (async (): Promise<void> => {
        try {
          if ((await availability(true)) !== 'available') return;
          const { timeoutMs } = deviceRoute(deps.routing());
          // The first call after the model loads is known to fail ("unable to create a session")
          // and succeed right after, so one failure gets one more try of the same call.
          for (let tries = 0; tries < 2; tries += 1) {
            try {
              const request = { mode: 'ONLY_ON_DEVICE', system: '', prompt: 'Reply with the single word: ok', schema: null, cloudModel: null, timeoutMs } as const;
              await queue.run((slot) => callModel(port, request, timers, slot), { priority: 'warmUp' });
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
