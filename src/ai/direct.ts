// hearTurn's runner: one deadline around the interview's speech engine (directHear.ts), the
// telemetry record, and the miss in the session's words. No other engine is asked: a miss rejects
// with AiMissError and the caller may ask the same engine again.

import { AiAbortedError, AiMissError, DEFAULT_ROUTING } from '@/contracts';
import type { AiDeps, AiResult, HearingNotes, MissReason, RunOpts, TaskIO } from '@/contracts';
import { withDeadline } from './attempt';
import type { DeviceSessions } from './deviceSession';
import type { DeviceQueue } from './deviceQueue';
import { ModelError, toModelError } from './port';
import type { Timers } from './port';
import { createHearer } from './directHear';
import type { Reached } from './directHear';
import type { SpeechServer } from './speechServer';
import { hearingSystem, problemLine } from './tasks/hearTurn';

type HearIn = TaskIO['hearTurn']['in'];
type HearOut = TaskIO['hearTurn']['out'];

/** One finished hearing call, for telemetry (both engines run on this computer: 'on_device'). */
export interface HearRecord {
  latencyMs: number;
  ok: boolean;
  speculative?: boolean;
  discarded?: boolean;
}

export interface DirectDeps {
  deps: AiDeps;
  device: DeviceSessions;
  queue: DeviceQueue;
  timers: Timers;
  record(call: HearRecord): void;
  /** The local speech server (Whisper on this computer's GPU); null when this client has none. */
  speechServer: SpeechServer | null;
}

export interface DirectRunner {
  run(input: HearIn, opts?: RunOpts): Promise<AiResult<HearOut>>;
  prepareInterview(notes: HearingNotes): Promise<void>;
}

const AVAILABLE_TTL_MS = 30_000;
const NOT_AVAILABLE_TTL_MS = 5_000;
const PROBE_TIMEOUT_MS = 1_500;

function positive(value: number | undefined, byDefault: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : byDefault;
}

/** Why the engine did not answer, in the session's words. */
export function missReason(error: ModelError, timedOut: boolean): MissReason {
  if (timedOut || error.kind === 'timeout' || error.kind === 'busy') return 'timeout';
  if (error.kind === 'http') return error.status === 429 ? 'quota' : 'error';
  if (error.kind === 'network') return 'offline';
  if (error.kind === 'unavailable') return 'unavailable';
  if (error.kind === 'bad_output' || error.kind === 'blocked') return 'badOutput';
  return 'error';
}

/** The miss message when the runner's own deadline ended the call. */
export function deadlineMessage(ms: number): string {
  return `no answer within ${Math.round(ms)} ms`;
}

/** Rejects with ModelError 'aborted' as soon as the signal fires; otherwise settles with the promise. */
function racing<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new ModelError('aborted', 'cancelled'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new ModelError('aborted', 'cancelled'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (err: unknown) => { signal.removeEventListener('abort', onAbort); reject(toModelError(err)); },
    );
  });
}

export function createDirectRunner(d: DirectDeps): DirectRunner {
  const { deps, device, queue, timers } = d;
  let notes: HearingNotes | null = null;
  let probe: { value: string; at: number } | null = null;

  /** Can Gemini Nano take audio here? Cached briefly: it is asked before every Nano hearing call. */
  async function deviceReady(_kind: 'audio', signal: AbortSignal): Promise<boolean> {
    const now = timers.now();
    if (probe && now - probe.at < (probe.value === 'available' ? AVAILABLE_TTL_MS : NOT_AVAILABLE_TTL_MS)) return probe.value === 'available';
    let value: string;
    try {
      value = await racing(withDeadline(device.audioAvailability(), PROBE_TIMEOUT_MS, timers, 'not_responding'), signal);
    } catch (err) {
      if (toModelError(err).kind === 'aborted') throw err;
      value = 'unavailable';
    }
    probe = { value, at: timers.now() };
    return value === 'available';
  }

  const hearer = createHearer({ device, queue, timers, speechServer: d.speechServer, deviceReady, notes: () => notes });

  async function run(input: HearIn, opts: RunOpts = {}): Promise<AiResult<HearOut>> {
    const started = timers.now();
    const deadlineMs = opts.deadlineMs !== undefined
      ? positive(opts.deadlineMs, 1)
      : positive(deps.routing().hearing?.deadlineMs, DEFAULT_ROUTING.hearing.deadlineMs);
    const speculative = Boolean(opts.speculative);
    const outer = opts.signal;
    const flags = speculative ? { speculative: true } : {};
    const elapsed = (): number => Math.max(0, Math.round(timers.now() - started));

    const controller = new AbortController();
    let timedOut = false;
    const cancelTimer = timers.setTimer(() => { timedOut = true; controller.abort(); }, deadlineMs);
    const onAbort = (): void => controller.abort();
    outer?.addEventListener('abort', onAbort, { once: true });
    if (outer?.aborted) controller.abort();
    const reached: Reached = { model: false };

    let error: ModelError;
    try {
      const value = await hearer.hear(input, controller.signal, outer ?? null, speculative, reached, started + deadlineMs);
      const latencyMs = elapsed();
      d.record({ latencyMs, ok: true, ...flags });
      return { value, source: 'on_device', latencyMs, task: 'hearTurn' };
    } catch (err) {
      error = toModelError(err);
    } finally {
      cancelTimer();
      outer?.removeEventListener('abort', onAbort);
    }

    if (outer?.aborted) {
      // The caller stopped it: a speculative call that had not answered is discarded. A call stopped
      // before the engine was asked ran nothing, and the meter shows only what really ran.
      if (reached.model || speculative) d.record({ latencyMs: elapsed(), ok: false, ...flags, ...(speculative ? { discarded: true } : {}) });
      throw new AiAbortedError('hearTurn');
    }
    const reason = missReason(error, timedOut);
    // Our own deadline aborts the call through the same signal as a caller would: say so in its
    // words, never "cancelled".
    const message = timedOut ? deadlineMessage(deadlineMs) : error.message;
    if (reached.model) d.record({ latencyMs: elapsed(), ok: false, ...flags });
    throw new AiMissError('hearTurn', input.engine, reason, `hearTurn missed on ${input.engine} (${reason}): ${message}`);
  }

  return {
    run,
    async prepareInterview(next: HearingNotes): Promise<void> {
      notes = next;
      try {
        // Only a model that is already here: creating a session for a 'downloadable' one would start a download.
        if (!(await deviceReady('audio', new AbortController().signal))) return;
        await device.prepare(hearingSystem(problemLine(next.title, next.statement), next.vocabulary));
      } catch {
        // Best effort: the first hearing call creates it.
      }
    },
  };
}
