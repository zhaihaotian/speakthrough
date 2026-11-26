// The AI client: one entry point for every task. It decides where a call may run (router), tries
// the backends in order with a deadline on each, validates what comes back, falls to the task's
// deterministic rule when no model can answer, and records what really happened.

import { AiAbortedError, AiUnavailableError, DIRECT_TASKS } from '@/contracts';
import type { AiClient, AiDeps, AiResult, AiSource, BrainNotes, RunOpts, SpeechChunk, TaskIO, TaskName } from '@/contracts';
import { callModel, withDeadline } from './attempt';
import { createDirectRunner } from './direct';
import type { DirectRecord, DirectTask } from './direct';
import { browserDeviceModel, createDeviceSessions } from './deviceSession';
import type { DeviceModel } from './deviceSession';
import { CloudRun, ModelHealth, interactivePolicy, strongPolicy } from './cloudChain';
import type { AttemptInfo } from './cloudChain';
import { createDeviceQueue } from './deviceQueue';
import type { QueuePriority } from './deviceQueue';
import { CLOUD_TOKEN_CAP, HARD_TOKEN_CAP, fitPrompt } from './packer';
import { ModelError, realTimers, toModelError } from './port';
import type { GenerateRequest, ModelPort, Timers } from './port';
import { STRONG_TASKS, resolveRoute } from './router';
import type { Route } from './router';
import type { JsonSchema } from './schema';
import type { SpeechServer } from './speechServer';
import { TASKS } from './tasks';
import type { TextTaskName } from './tasks';
import { speakLine } from './voice';
import type { VoiceStats } from './voice';

/**
 * RunOpts plus an optional progress callback, told before each cloud try of a run. Not in the
 * contract (yet): a caller passes an object of this shape where RunOpts is expected.
 */
export type AiRunOpts = RunOpts & { onAttempt?: (info: AttemptInfo) => void };

/** Nobody waits on these turn by turn: they take the on-device model only when it is free. */
const BACKGROUND_TASKS: readonly TaskName[] = ['polishEnglish'];
/** A phrasing tip that could not start within this long would arrive too late to help. */
export const BACKGROUND_MAX_WAIT_MS = 10_000;

/** Wave 12: coachTurns on Gemini Nano, this many turns per call (about 110 characters a second of output). */
export const COACH_DEVICE_BATCH = 3;
/** A batch of three turns writes up to about 900 characters: more than the usual on-device timeout. */
export const COACH_DEVICE_TIMEOUT_MS = 20_000;
/** Consecutive failed device batches after which the rest are not tried. */
const COACH_MAX_FAILED_BATCHES = 2;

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

function priorityOf(task: TaskName): QueuePriority {
  return BACKGROUND_TASKS.includes(task) ? 'background' : 'interactive';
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

/**
 * `device` is Chrome's LanguageModel for the v0.3 direct sessions (interviewerTurn, hearTurn);
 * null when this browser has none. Tests pass a fake. `speechServer` (wave 12b): the local speech
 * server hearTurn tries first; null (the default) = Gemini Nano only.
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
  // Models out of daily quota (or gone) are skipped for the rest of this page session.
  const health = new ModelHealth();
  const direct = createDirectRunner({
    deps, port, device: createDeviceSessions(device), queue, timers, speechServer,
    record(call: DirectRecord) {
      // The local speech server is this computer too (wave 12b): its calls are 'on_device'.
      const source: AiSource = call.engine === 'cloud' ? 'cloud' : 'on_device';
      try {
        deps.meter.record({
          t: deps.sessionClock(), task: call.task, source, latencyMs: call.latencyMs, ok: call.ok,
          ...(source === 'cloud' && call.model ? { model: call.model } : {}),
          ...(call.speculative ? { speculative: true } : {}),
          ...(call.discarded ? { discarded: true } : {}),
        });
      } catch (err) {
        console.warn('[ai] could not record a call', err);
      }
    },
  });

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

  async function viaModels(task: TextTaskName, spec: LooseSpec, input: unknown, route: Route, opts: AiRunOpts, trace: Trace): Promise<Outcome | null> {
    const { signal } = opts;
    let prompt: string | null = null;
    // Built once, and only if some model is actually going to be called.
    const getPrompt = (): string => (prompt ??= fitPrompt(spec.system, spec.buildPrompt(input), route.cloudOnly ? CLOUD_TOKEN_CAP : HARD_TOKEN_CAP));
    const policy = STRONG_TASKS.includes(task) ? strongPolicy(route.cloudTimeoutMs) : interactivePolicy(route.cloudTimeoutMs);
    const cloud = new CloudRun(task, policy, health, timers, trace, opts.onAttempt);

    /** `onDevice`: the call will run on Gemini Nano, so it waits for its turn. */
    const call = async (mode: 'ONLY_ON_DEVICE' | 'PREFER_ON_DEVICE' | 'ONLY_IN_CLOUD', cloudModel: string | null, timeoutMs: number, onDevice: boolean): Promise<Outcome> => {
      // The router already keeps a clamped call on the device. This is the second lock on that door.
      if (route.clamped && mode !== 'ONLY_ON_DEVICE') throw new ModelError('unavailable', 'this call is not allowed to use the cloud');
      const request: Omit<GenerateRequest, 'signal'> = { mode, system: spec.system, prompt: getPrompt(), schema: spec.schema, cloudModel, timeoutMs };
      const result = onDevice
        ? await queue.run((slot) => callModel(port, request, timers, slot), {
          priority: priorityOf(task), ...(signal ? { signal } : {}), maxWaitMs: BACKGROUND_MAX_WAIT_MS,
        })
        : await callModel(port, request, timers, signal);
      let value: unknown;
      try {
        value = spec.parse(result.text, input);
      } catch (err) {
        throw new ModelError('bad_output', err instanceof Error ? err.message : String(err));
      }
      const model = result.source === 'cloud' ? (result.model ?? cloudModel ?? undefined) : undefined;
      return { value, source: result.source, fellBack: result.source === 'cloud' && trace.deviceFailed, ...(model ? { model } : {}) };
    };

    /** An on-device failure. A job dropped from the queue skips the cloud too: it is simply late. */
    const deviceFailed = (err: unknown): void => {
      const error = toModelError(err);
      trace.lastError = error;
      if (error.kind === 'busy') throw error;
      if (error.kind === 'aborted') return;
      trace.deviceFailed = true;
      // Ask Chrome again next time instead of trusting a stale "available".
      cached = null;
    };

    const deviceOnly = async (): Promise<Outcome | null> => {
      // Not ready means no call at all: in this mode the SDK would start a model download as a
      // side effect, or wait for one, and neither belongs in the middle of an interview.
      if ((await availability()) !== 'available') return null;
      try {
        return await call('ONLY_ON_DEVICE', null, route.deviceTimeoutMs, true);
      } catch (err) {
        deviceFailed(err);
        return null;
      }
    };

    const walkCloud = (from: number): Promise<Outcome | null> =>
      cloud.walk(route.cloudModels, from, (model, timeoutMs) => call('ONLY_IN_CLOUD', model, timeoutMs, false), signal);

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
    // The hybrid call's cloud leg: the first model this page session has not ruled out.
    const firstIndex = route.cloudModels.findIndex((model) => cloud.usable(model));
    const first = firstIndex >= 0 ? route.cloudModels[firstIndex] : undefined;
    const state = route.device === 'prefer' ? await availability() : 'unavailable';
    // The SDK asks Chrome the same question before every hybrid call. If Chrome did not answer
    // us, it will not answer the SDK either, so go straight to the cloud instead of waiting twice.
    if (route.device === 'prefer' && first !== undefined && state !== 'not_responding') {
      // Hybrid inference proper: the SDK picks on-device when the model is ready, else the cloud.
      const onDevice = state === 'available';
      const timeoutMs = onDevice ? route.deviceTimeoutMs : cloud.begin(first);
      if (timeoutMs === null) return null;
      try {
        return await call('PREFER_ON_DEVICE', first, timeoutMs, onDevice);
      } catch (err) {
        const error = toModelError(err);
        if (error.kind === 'aborted') { trace.lastError = error; return null; }
        // An HTTP status can only come from the cloud leg, whatever we expected.
        if (!onDevice || error.kind === 'http') {
          trace.lastCloudModel = first;
          if (cloud.failed(first, error) === 'stop') return null;
          from = firstIndex + 1;
        } else {
          // The SDK does not fall back when an on-device prompt throws or hangs. We do.
          deviceFailed(error);
        }
      }
    }
    return walkCloud(from);
  }

  async function runText<K extends TextTaskName>(task: K, input: TaskIO[K]['in'], opts: AiRunOpts = {}): Promise<AiResult<TaskIO[K]['out']>> {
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
    // v0.3 layer 1: the rule alone, no model (ignored by tasks that have no rule).
    if (opts.ruleOnly && spec.rule) return finish({ value: spec.rule(input), source: 'rule', fellBack: false });

    const trace: Trace = { deviceFailed: false };
    let route: Route | null = null;
    try {
      route = resolveRoute(task, deps.routing(), { online: deps.online(), cloudAllowedForPrivate: deps.cloudAllowedForPrivate() }, opts);
      const outcome = await viaModels(task, spec, input, route, opts, trace);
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
    // The caller stopped it: not a failure, nothing to fall back on.
    if (opts.signal?.aborted) throw new AiAbortedError(task);
    const reason = !deps.online() ? 'this device is offline'
      : route?.clamped ? 'this call is not allowed to use the cloud'
      : trace.lastError ? trace.lastError.message
      : 'no cloud model is configured';
    throw new AiUnavailableError(task, `${task} is unavailable: ${reason}`);
  }

  /**
   * Wave 12: coachTurns. Consented (and online): one cloud call for the whole interview. Otherwise,
   * or when the cloud does not answer: Gemini Nano, COACH_DEVICE_BATCH turns per call, in order,
   * until the turns run out or the caller's signal fires; then it RESOLVES with the items written so
   * far (the caller decides how long to wait; S5: 25 s). No model at all: the rule's empty list.
   * One telemetry record per run.
   */
  async function runCoach(input: TaskIO['coachTurns']['in'], opts: AiRunOpts): Promise<AiResult<TaskIO['coachTurns']['out']>> {
    const task = 'coachTurns' as const;
    const started = timers.now();
    const spec = TASKS.coachTurns as unknown as LooseSpec;
    const finish = (outcome: Outcome): AiResult<TaskIO['coachTurns']['out']> => {
      const latencyMs = record(task, started, { ...outcome, ok: true });
      return {
        value: outcome.value as TaskIO['coachTurns']['out'], source: outcome.source, latencyMs, task,
        ...(outcome.source === 'cloud' && outcome.model ? { model: outcome.model } : {}),
      };
    };
    const certain = spec.prefilter?.(input);
    if (certain !== null && certain !== undefined) return finish({ value: certain, source: 'rule', fellBack: false });
    if (opts.ruleOnly) return finish({ value: spec.rule?.(input) ?? { items: [] }, source: 'rule', fellBack: false });

    const trace: Trace = { deviceFailed: false };
    try {
      const route = resolveRoute(task, deps.routing(), { online: deps.online(), cloudAllowedForPrivate: deps.cloudAllowedForPrivate() }, opts);
      if (!route.clamped && route.order === 'cloud-first' && route.cloudModels.length > 0) {
        // The whole transcript in one call: the cloud prompt cap, no device leg in this walk.
        const cloudRoute: Route = { ...route, device: 'none', cloudOnly: true };
        const fromCloud = await viaModels(task, spec, input, cloudRoute, opts, trace);
        if (fromCloud) return finish(fromCloud);
      }
      if (route.device !== 'none' && !opts.signal?.aborted) {
        const deviceRoute: Route = {
          ...route, device: 'only', cloudModels: [], order: 'device-first', cloudOnly: false,
          deviceTimeoutMs: Math.max(route.deviceTimeoutMs, COACH_DEVICE_TIMEOUT_MS),
        };
        const items: TaskIO['coachTurns']['out']['items'] = [];
        let answered = false;
        let failedInARow = 0;
        for (let i = 0; i < input.turns.length && !opts.signal?.aborted; i += COACH_DEVICE_BATCH) {
          const batch = { ...input, turns: input.turns.slice(i, i + COACH_DEVICE_BATCH) };
          let outcome: Outcome | null = null;
          try {
            outcome = await viaModels(task, spec, batch, deviceRoute, opts, trace);
          } catch (err) {
            trace.lastError = toModelError(err);
          }
          if (outcome) {
            answered = true;
            failedInARow = 0;
            items.push(...(outcome.value as TaskIO['coachTurns']['out']).items);
          } else if ((failedInARow += 1) >= COACH_MAX_FAILED_BATCHES && !answered) {
            break;
          }
        }
        if (answered) return finish({ value: { items }, source: 'on_device', fellBack: false });
      }
    } catch (err) {
      trace.lastError = toModelError(err);
    }
    return finish({ value: spec.rule?.(input) ?? { items: [] }, source: 'rule', fellBack: false });
  }

  async function runSpeak(input: TaskIO['speak']['in'], opts: RunOpts): Promise<AiResult<TaskIO['speak']['out']>> {
    const stats: VoiceStats = { source: 'cloud', latencyMs: 0 };
    const chunks: SpeechChunk[] = [];
    const recordSpeak = (started: number, outcome: { source: AiSource; model?: string; ok: boolean }, endedAt: number): number => record('speak', started, outcome, endedAt);
    for await (const chunk of speakLine(deps, port, timers, health, input.text, opts, recordSpeak, stats)) chunks.push(chunk);
    return {
      value: { audio: concat(chunks), mimeType: chunks[0]?.mimeType ?? 'audio/wav' },
      source: stats.source, latencyMs: stats.latencyMs, task: 'speak',
      ...(stats.source === 'cloud' && stats.model ? { model: stats.model } : {}),
    };
  }

  return {
    run<K extends TaskName>(task: K, input: TaskIO[K]['in'], opts?: RunOpts): Promise<AiResult<TaskIO[K]['out']>> {
      if (task === 'speak') return runSpeak(input as TaskIO['speak']['in'], opts ?? {}) as Promise<AiResult<TaskIO[K]['out']>>;
      if (task === 'coachTurns') return runCoach(input as TaskIO['coachTurns']['in'], (opts ?? {}) as AiRunOpts) as Promise<AiResult<TaskIO[K]['out']>>;
      if (DIRECT_TASKS.includes(task)) return direct.run(task as DirectTask, input as TaskIO[DirectTask]['in'], opts) as Promise<AiResult<TaskIO[K]['out']>>;
      return runText(task as TextTaskName, input as TaskIO[TextTaskName]['in'], opts) as Promise<AiResult<TaskIO[K]['out']>>;
    },

    speakStream(text: string, opts?: RunOpts): AsyncIterable<SpeechChunk> {
      // No telemetry here: the Speaker records the lines it actually plays.
      return speakLine(deps, port, timers, health, text, opts ?? {}, null, { source: 'cloud', latencyMs: 0 });
    },

    prepareInterview(notes: BrainNotes): Promise<void> {
      return direct.prepareInterview(notes);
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
