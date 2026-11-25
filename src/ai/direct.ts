// The v0.3 DIRECT_TASKS (interviewerTurn, hearTurn). They have no rule and no hybrid routing: the
// caller names the engines (RunOpts.engines, default ['device']) and one deadline covers them all.
// A miss rejects with AiMissError (the engine and why), so the session can fall to layer 1, keep
// the draft, or switch engines. Privacy is checked here again on every call, behind the caller:
// audio never goes to the cloud, and the brain goes to the cloud only when the user chose hybrid
// (or cloud mode on a machine without Nano).

import { AUDIO_TASKS, AiAbortedError, AiMissError, DEFAULT_ROUTING, HYBRID_TASKS } from '@/contracts';
import type { AiDeps, AiResult, BrainEngine, BrainNotes, MissReason, RunOpts, TaskIO, TaskName } from '@/contracts';
import { callModel, withDeadline } from './attempt';
import type { DeviceSessions } from './deviceSession';
import type { DeviceQueue } from './deviceQueue';
import { BadOutputError } from './json';
import { CLOUD_TOKEN_CAP, fitPrompt } from './packer';
import { ModelError, toModelError } from './port';
import type { ModelPort, Timers } from './port';
import {
  MEANING_INSTRUCTION, TRANSCRIBE_INSTRUCTION, cleanTranscript, detectLang, hearingProblem, hearingSystem, langFor, problemLine,
} from './tasks/hearTurn';
import { interviewerTurn } from './tasks/interviewerTurn';

export type DirectTask = 'interviewerTurn' | 'hearTurn';

/** One finished direct call, for telemetry. */
export interface DirectRecord {
  task: DirectTask;
  engine: BrainEngine;
  latencyMs: number;
  ok: boolean;
  model?: string;
  speculative?: boolean;
  discarded?: boolean;
}

export interface DirectDeps {
  deps: AiDeps;
  port: ModelPort;
  device: DeviceSessions;
  queue: DeviceQueue;
  timers: Timers;
  record(call: DirectRecord): void;
}

export interface DirectRunner {
  run<K extends DirectTask>(task: K, input: TaskIO[K]['in'], opts?: RunOpts): Promise<AiResult<TaskIO[K]['out']>>;
  prepareInterview(notes: BrainNotes): Promise<void>;
}

const AVAILABLE_TTL_MS = 30_000;
const NOT_AVAILABLE_TTL_MS = 5_000;
const PROBE_TIMEOUT_MS = 1_500;

function positive(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** Why an engine did not answer, in the session's words. */
/** Sampling temperature of the cloud brain: low, so the same turn gets the same kind of reply. */
export const BRAIN_TEMPERATURE = 0.3;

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

function brainInitial(notes: BrainNotes): LanguageModelMessage[] {
  return [
    { role: 'system', content: `${interviewerTurn.deviceSystem}\n\n${interviewerTurn.notesText(notes)}` },
    ...interviewerTurn.fewShot(),
  ];
}

/** Words for the hearing base before the session sends its own: the problem's nouns and names. */
function notesVocabulary(notes: BrainNotes): string[] {
  const params = [...notes.entry.matchAll(/(\w+)\s*:/g)].map((m) => m[1] ?? '').filter(Boolean);
  const fn = /def\s+(\w+)/.exec(notes.entry)?.[1];
  return [...(fn ? [fn] : []), ...params];
}

/** Set once a model was really asked (the queue started the job, or the cloud request went out). */
interface Reached {
  model: boolean;
}

export function createDirectRunner(d: DirectDeps): DirectRunner {
  const { deps, port, device, queue, timers } = d;
  let notes: BrainNotes | null = null;
  // Whether the brain base was asked for since the notes last changed (review m3: the flag may turn on mid-interview).
  let brainBaseAsked = false;
  const probes: Record<'text' | 'audio', { value: string; at: number } | null> = { text: null, audio: null };

  /** The cloud may take this task now: never for audio; the brain only with the user's choice. */
  function cloudPermitted(task: TaskName): boolean {
    if (AUDIO_TASKS.includes(task)) return false;
    if (HYBRID_TASKS.includes(task)) return Boolean(deps.cloudBrainAllowed?.()) || deps.cloudAllowedForPrivate();
    return false;
  }

  /**
   * Decision 1 (wave 4): Gemini Nano does not word replies unless the routing turns it on or the
   * evals page measures it. Measured on the device it was too slow and copied the prepared line.
   */
  function deviceBrainOn(): boolean {
    return deps.routing().deviceBrain === true || deps.deviceBrainAllowed?.() === true;
  }

  async function deviceReady(kind: 'text' | 'audio', signal: AbortSignal): Promise<boolean> {
    const cached = probes[kind];
    const now = timers.now();
    if (cached && now - cached.at < (cached.value === 'available' ? AVAILABLE_TTL_MS : NOT_AVAILABLE_TTL_MS)) return cached.value === 'available';
    let value: string;
    try {
      const probe = kind === 'audio' ? device.audioAvailability() : device.textAvailability();
      value = await racing(withDeadline(probe, PROBE_TIMEOUT_MS, timers, 'not_responding'), signal);
    } catch (err) {
      if (toModelError(err).kind === 'aborted') throw err;
      value = 'unavailable';
    }
    probes[kind] = { value, at: timers.now() };
    return value === 'available';
  }

  function deadlineFor(task: DirectTask, engines: readonly BrainEngine[], opts: RunOpts): number {
    const routing = deps.routing();
    if (opts.deadlineMs !== undefined) return positive(opts.deadlineMs, 1);
    if (task === 'hearTurn') return positive(routing.hearing?.deadlineMs, DEFAULT_ROUTING.hearing.deadlineMs);
    return engines[0] === 'cloud'
      ? positive(routing.brain?.cloudDeadlineMs, DEFAULT_ROUTING.brain.cloudDeadlineMs)
      : positive(routing.brain?.deviceDeadlineMs, DEFAULT_ROUTING.brain.deviceDeadlineMs);
  }

  /**
   * routing.deviceBrain can turn on after prepareInterview skipped the brain base. The next other
   * call (hearing runs before every turn) starts it in the background, so the first device turn
   * does not pay the whole prompt inside its deadline. Not from interviewerTurn: it creates its own.
   */
  function warmBrainBase(): void {
    const current = notes;
    if (brainBaseAsked || !current || !deviceBrainOn()) return;
    brainBaseAsked = true;
    void deviceReady('text', new AbortController().signal)
      .then((ready) => (ready && notes === current ? device.prepare(brainInitial(current), null) : undefined))
      .catch(() => { /* best effort: the first device turn creates it */ });
  }

  async function brainOnDevice(input: TaskIO['interviewerTurn']['in'], signal: AbortSignal, reached: Reached): Promise<string> {
    if (!(await deviceReady('text', signal))) throw new ModelError('unavailable', 'the on-device model is not available');
    const initial = brainInitial(input.notes);
    const user = interviewerTurn.turnPrompt(input);
    const schema = interviewerTurn.deviceSchemaFor(input.notes);
    return queue.run((slot) => { reached.model = true; return device.promptBrain(initial, user, schema, slot); }, { priority: 'interactive', signal });
  }

  /** One try on the first model of the chain: the deadline has no room for a chain walk or a retry. */
  function firstCloudModel(): string | undefined {
    return deps.routing().cloudModelChain?.find((m) => typeof m === 'string' && m.trim())?.trim();
  }

  async function brainInCloud(input: TaskIO['interviewerTurn']['in'], signal: AbortSignal, leftMs: number, reached: Reached): Promise<{ text: string; model: string }> {
    if (!deps.online()) throw new ModelError('network', 'this device is offline');
    const model = firstCloudModel();
    if (!model) throw new ModelError('unavailable', 'no cloud model is configured');
    reached.model = true;
    const result = await callModel(port, {
      mode: 'ONLY_IN_CLOUD',
      system: interviewerTurn.system,
      prompt: fitPrompt(interviewerTurn.system, interviewerTurn.buildPrompt(input), CLOUD_TOKEN_CAP),
      schema: interviewerTurn.schemaFor(input.notes),
      cloudModel: model,
      timeoutMs: leftMs,
      // Measured 2026-11-25 with the wave-10 prompt: at the default temperature the same moment
      // passed in one eval run and failed in the next. A reply should not depend on the draw.
      temperature: BRAIN_TEMPERATURE,
    }, timers, signal);
    if (result.source !== 'cloud') throw new ModelError('unknown', 'a cloud-only call did not come from the cloud');
    return { text: result.text, model: result.model ?? model };
  }

  async function hearOnDevice(input: TaskIO['hearTurn']['in'], signal: AbortSignal, speculative: boolean, reached: Reached): Promise<TaskIO['hearTurn']['out']> {
    if (!(await deviceReady('audio', signal))) throw new ModelError('unavailable', 'the on-device model cannot take audio here');
    const system = hearingSystem(notes ? problemLine(notes.title, notes.statement) : null, input.vocabulary);
    const listen = async (instruction: string, slot: AbortSignal): Promise<string> => {
      const text = cleanTranscript(await device.promptHearing(system, input.audio, instruction, slot));
      const problem = hearingProblem(text, input.durationMs);
      if (problem) throw new ModelError('bad_output', `hearing: ${problem}`);
      return text;
    };
    return queue.run(async (slot) => {
      reached.model = true;
      const transcript = await listen(TRANSCRIBE_INSTRUCTION, slot);
      const lang = langFor(input.purpose, transcript);
      if (lang === 'en') return { text: transcript, lang, original: null };
      // Only now, and only for Mandarin, the meaning prompt (it paraphrases English speech).
      const meaning = await listen(MEANING_INSTRUCTION, slot);
      if (detectLang(meaning) !== 'en') throw new ModelError('bad_output', 'hearing: the meaning is not in English');
      return { text: meaning, lang, original: transcript };
    }, { priority: speculative ? 'speculative' : 'interactive', signal });
  }

  async function run<K extends DirectTask>(task: K, input: TaskIO[K]['in'], opts: RunOpts = {}): Promise<AiResult<TaskIO[K]['out']>> {
    const started = timers.now();
    const engines: readonly BrainEngine[] = opts.engines && opts.engines.length > 0 ? opts.engines : ['device'];
    const deadlineMs = deadlineFor(task, engines, opts);
    const speculative = Boolean(opts.speculative);
    const outer = opts.signal;
    if (task === 'interviewerTurn') notes = (input as TaskIO['interviewerTurn']['in']).notes;
    else warmBrainBase();

    const controller = new AbortController();
    let timedOut = false;
    const cancelTimer = timers.setTimer(() => { timedOut = true; controller.abort(); }, deadlineMs);
    const onAbort = (): void => controller.abort();
    outer?.addEventListener('abort', onAbort, { once: true });
    if (outer?.aborted) controller.abort();

    let lastEngine: BrainEngine | null = null;
    let lastReason: MissReason | null = null;
    let lastMessage = '';
    let attempted: BrainEngine | null = null;
    let model: string | undefined;
    const reached: Reached = { model: false };
    const elapsed = (): number => Math.max(0, Math.round(timers.now() - started));
    const flags = speculative ? { speculative: true } : {};

    try {
      for (const engine of engines) {
        if (controller.signal.aborted) break;
        if (task === 'interviewerTurn' && engine === 'device' && !deviceBrainOn()) {
          // No session, no queue slot, no record: nothing ran. An earlier engine's miss keeps its
          // reason, because the session counts cloud misses in a row by it.
          if (lastReason === null) {
            lastEngine = engine;
            lastReason = 'unavailable';
            lastMessage = 'the device does not word replies (routing.deviceBrain is off)';
          }
          continue;
        }
        lastEngine = engine;
        if (engine === 'cloud' && !cloudPermitted(task)) {
          lastReason = 'refused';
          lastMessage = `${task} may not use the cloud here`;
          continue;
        }
        try {
          attempted = engine;
          if (engine === 'cloud') model = firstCloudModel();
          let value: TaskIO[K]['out'];
          if (task === 'hearTurn') {
            if (engine !== 'device') throw new ModelError('unavailable', 'hearing runs on the device only');
            value = await hearOnDevice(input as TaskIO['hearTurn']['in'], controller.signal, speculative, reached) as TaskIO[K]['out'];
          } else {
            const brainIn = input as TaskIO['interviewerTurn']['in'];
            let text: string;
            if (engine === 'cloud') {
              const left = deadlineMs - (timers.now() - started);
              text = (await brainInCloud(brainIn, controller.signal, Math.max(1, left), reached)).text;
            } else {
              text = await brainOnDevice(brainIn, controller.signal, reached);
            }
            try {
              value = interviewerTurn.parse(text, brainIn, engine) as TaskIO[K]['out'];
            } catch (err) {
              throw new ModelError('bad_output', err instanceof BadOutputError ? err.message : String(err));
            }
          }
          const latencyMs = elapsed();
          d.record({ task, engine, latencyMs, ok: true, ...(engine === 'cloud' && model ? { model } : {}), ...flags });
          return {
            value, source: engine === 'cloud' ? 'cloud' : 'on_device', latencyMs, task,
            ...(engine === 'cloud' && model ? { model } : {}),
          };
        } catch (err) {
          const error = toModelError(err);
          if (outer?.aborted) break;
          lastReason = missReason(error, timedOut);
          // Our own deadline aborts the call through the same signal as a caller would: say so
          // in its words, never "cancelled" (wave 10, decision 4).
          lastMessage = timedOut ? deadlineMessage(deadlineMs) : error.message;
          // Nothing was asked of a model that does not exist here: no call to record.
          if (lastReason === 'unavailable' || (engine === 'cloud' && lastReason === 'offline' && !deps.online())) attempted = null;
          if (timedOut) break;
        }
      }
    } finally {
      cancelTimer();
      outer?.removeEventListener('abort', onAbort);
    }

    if (outer?.aborted) {
      // The caller stopped it (speech resumed): a speculative call that had not answered is discarded.
      // A call stopped before any model was asked (still waiting in the queue) ran nothing: the
      // meter shows only what really ran (rule 8), except the speculative discard the contract counts.
      if (reached.model || speculative) d.record({ task, engine: attempted ?? lastEngine ?? 'device', latencyMs: elapsed(), ok: false, ...flags, ...(speculative ? { discarded: true } : {}) });
      throw new AiAbortedError(task);
    }
    if (timedOut && lastReason === null) {
      lastReason = 'timeout';
      lastMessage = deadlineMessage(deadlineMs);
    }
    if (attempted && reached.model) d.record({ task, engine: attempted, latencyMs: elapsed(), ok: false, ...(attempted === 'cloud' && model ? { model } : {}), ...flags });
    const reason = lastReason ?? 'unavailable';
    throw new AiMissError(task, lastEngine, reason, `${task} missed on ${lastEngine ?? 'no engine'} (${reason})${lastMessage ? `: ${lastMessage}` : ''}`);
  }

  return {
    run,
    async prepareInterview(next: BrainNotes): Promise<void> {
      notes = next;
      brainBaseAsked = deviceBrainOn();
      try {
        // Only models that are already here: creating a session for a 'downloadable' one would start a download.
        const probe = new AbortController().signal;
        const [text, audio] = await Promise.all([deviceReady('text', probe), deviceReady('audio', probe)]);
        await device.prepare(
          text && deviceBrainOn() ? brainInitial(next) : null,
          audio ? hearingSystem(problemLine(next.title, next.statement), notesVocabulary(next)) : null,
        );
      } catch {
        // Best effort: the first real call creates what is missing.
      }
    },
  };
}
