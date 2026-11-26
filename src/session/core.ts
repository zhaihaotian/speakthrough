// What every part of the session controller shares: the store, the clock, the transcript, the
// session's memory for the report, the microphone pill, and one guarded way to call the AI layer.

import { ON_DEVICE_TASKS, PRIVATE_TASKS, SPOKEN_TEXT_TASKS } from '@/contracts';
import type {
  AiResult, MicView, Policy, Problem,
  RunOpts, SessionDeps, SessionView, TaskIO, TaskName, TranscriptLine, Turn,
} from '@/contracts';
import { emptyMemory } from './memory';
import type { SessionMemory } from './memory';
import { withLine, withLinePatch } from './store';
import type { Store } from './store';
import type { TimedResult, Timers } from './timers';

/** How long the candidate must have been quiet before an unprompted interviewer line starts. */
export const QUIET_MS = 1500;
/** Turns of context handed to the on-device tasks. */
const RECENT_TURNS = 6;

export { emptyMemory } from './memory';
export type { SessionMemory } from './memory';

export interface MicFlags {
  zh: boolean;
  speaking: boolean;
  userMuted: boolean;
}

export type LineInit = Pick<TranscriptLine, 'who' | 'text'> & Partial<Omit<TranscriptLine, 'id' | 'who' | 'text'>>;

export interface AskOpts {
  /** Give up after this long and return null (default: the AI layer's own worst case plus a margin). */
  capMs?: number;
  /** Never let this call reach the cloud. */
  deviceOnly?: boolean;
  /**
   * Wave 12 (RunOpts.consented): the user approved sending this very payload to the cloud (the
   * report dialog). Lifts the private-data lock for this one call. Never set without that approval.
   */
  consented?: boolean;
  /** Lets the caller withdraw the call (the user changed their mind). The model is told to stop. */
  signal?: AbortSignal;
  /**
   * Progress of a long cloud task while the AI layer retries. Handed to the client next to the
   * contract's RunOpts; a client that does not know it simply never calls it.
   */
  onAttempt?: (...info: unknown[]) => void;
  /** v0.3 run options passed through to the client as they are. */
  run?: Pick<RunOpts, 'ruleOnly' | 'engines' | 'deadlineMs' | 'speculative'>;
}

/** RunOpts plus the optional progress callback (wave 2: not in the contract, see AskOpts.onAttempt). */
type ClientOpts = RunOpts & { onAttempt?: (...info: unknown[]) => void };

export interface SessionCore {
  readonly deps: SessionDeps;
  readonly problem: Problem;
  readonly store: Store<SessionView>;
  readonly timers: Timers;
  readonly policy: Policy;
  readonly memory: SessionMemory;
  /** Aborted on dispose. */
  readonly signal: AbortSignal;
  alive(): boolean;
  /** The interview is running: started, not finished, not disposed. */
  live(): boolean;
  /** Whole seconds since the Start click (the frozen length once finished). */
  nowSec(): number;
  /**
   * nowSec(), never going backwards: the `at` of the next policy event. On the v0.3 path
   * (`precise`) it keeps the fraction, so that "finished before the question's playback ended"
   * is decided on the real times.
   */
  eventAt(): number;
  /** v0.3: an injected-clock time in seconds since the Start click (fraction kept); 0 before it. */
  secAt(ms: number): number;
  /** v0.3: `at` for an event that happened at `sec`, never before an event already dispatched. */
  clampAt(sec: number): number;
  secLeft(): number | null;
  addLine(init: LineInit): TranscriptLine;
  patchLine(id: string, patch: Partial<TranscriptLine>): void;
  /** Recent conversation, oldest first, optionally only what came before a given line. */
  recent(beforeLineId?: string): Turn[];
  privacy(where: 'device' | 'cloud', what: string, data: string): void;
  /** Runs an AI task with the session's abort signal and a deadlock guard. Never rejects. */
  call<K extends TaskName>(task: K, input: TaskIO[K]['in'], opts?: AskOpts): Promise<TimedResult<AiResult<TaskIO[K]['out']>>>;
  /** call() for tasks with a fallback at the call site: null = no usable answer. */
  ask<K extends TaskName>(task: K, input: TaskIO[K]['in'], opts?: AskOpts): Promise<AiResult<TaskIO[K]['out']> | null>;
  setMic(flags: Partial<MicFlags>): void;
  refreshMic(): void;
  /** Marks "the interviewer is working out a reply"; call the returned function when done. */
  thinking(): () => void;
  /**
   * Marks "the interviewer is waiting for a slow answer" (the cloud review). It shows as thinking
   * only while the interviewer is not waiting for the candidate: once it has asked them something
   * (the policy's `pending`), the pill listens until they have replied. Call the returned function
   * when the answer is in.
   */
  waiting(): () => void;
  /** Copies the meter and the privacy log into the view. */
  syncMeter(): void;
  /** The cloud voice was given interviewer lines: one row in the privacy log, the first time. */
  noteCloudVoice(): void;
  abort(): void;
}

/** Pure: what the microphone pill shows, most specific state first. */
export function micView(input: {
  status: SessionView['status'];
  speech: SessionDeps['speech']['state'];
  flags: MicFlags;
  thinking: boolean;
}): MicView {
  const { status, speech, flags, thinking } = input;
  if (status !== 'preparing' && status !== 'live') return 'off';
  if (flags.zh) return 'zh';
  if (flags.speaking) return 'speaking';
  if (thinking) return 'thinking';
  if (speech === 'denied') return 'denied';
  if (speech === 'unsupported') return 'unsupported';
  if (speech === 'off' || speech === 'error' || speech === 'starting') return 'off';
  if (flags.userMuted) return 'muted';
  return 'listening';
}

export function createCore(args: {
  deps: SessionDeps;
  store: Store<SessionView>;
  timers: Timers;
  policy: Policy;
  /** v0.3: event times keep their fraction (see eventAt). */
  precise?: boolean;
}): SessionCore {
  const { deps, store, timers, policy } = args;
  const precise = args.precise === true;
  const memory = emptyMemory();
  const controller = new AbortController();
  const flags: MicFlags = { zh: false, speaking: false, userMuted: false };
  let thinkingCount = 0;
  let waitCount = 0;
  let lineSeq = 0;
  let lastAt = 0;
  let cloudModeLogged = false;
  let cloudVoiceLogged = false;
  // Cloud mode is decided once, by the app, before the interview. If the model situation changes
  // half-way, this session still keeps what the candidate was told at the start.
  const cloudAllowed = deps.cloudMode === true;

  const alive = () => !controller.signal.aborted;
  const live = () => alive() && store.get().status === 'live';

  function secAt(ms: number): number {
    if (memory.startMs === null) return 0;
    const end = memory.endSec === null ? Number.POSITIVE_INFINITY : memory.endSec;
    return Math.min(end, Math.max(0, Math.round(ms - memory.startMs) / 1000));
  }

  function nowSec(): number {
    if (memory.endSec !== null) return memory.endSec;
    if (memory.startMs === null) return 0;
    return Math.max(0, Math.floor((timers.now() - memory.startMs) / 1000));
  }

  // A question the candidate has not answered yet gives them the floor: then the pill must not
  // say that the interviewer is busy, even while the cloud review is still on its way.
  function waitingShows(): boolean {
    if (waitCount === 0) return false;
    try {
      return policy.view().pending === null;
    } catch {
      return true;
    }
  }

  function refreshMic(): void {
    if (!alive()) return;
    const thinking = thinkingCount > 0 || waitingShows();
    const mic = micView({ status: store.get().status, speech: deps.speech.state, flags, thinking });
    store.patch({ mic, speechLocal: deps.speech.local });
  }

  function privacy(where: 'device' | 'cloud', what: string, data: string): void {
    if (!alive()) return;
    try {
      deps.meter.privacy({ t: nowSec(), where, what, data });
    } catch (err) {
      console.error('[session] could not write the privacy log', err);
    }
    syncMeter();
  }

  function syncMeter(): void {
    if (!alive()) return;
    const meter = deps.meter.snapshot();
    // The Speaker records one 'speak' call per line it played with the cloud voice: proof that
    // the interviewer's lines went to it, even for a line this session did not see played.
    if (meter.voice > 0) noteCloudVoice();
    store.patch({ meter, privacyLog: deps.meter.privacyLog() });
  }

  // The voice is not model inference and is counted apart from it (MeterSnapshot.voice), but the
  // text of the interviewer's lines does leave this device, and the log says so.
  function noteCloudVoice(): void {
    if (cloudVoiceLogged || !alive()) return;
    cloudVoiceLogged = true;
    privacy('cloud', 'Interviewer voice', "the text of the interviewer's lines (read aloud by a cloud voice)");
  }

  // The badge and the log follow what actually happened: an on-device task answered by the cloud
  // is the proof that this session is in cloud mode.
  function noteCloudAnswer(task: TaskName): void {
    // Wave 12: the Chinese help may use the cloud on any machine; its answer says nothing about cloud mode.
    if (!ON_DEVICE_TASKS.includes(task) || SPOKEN_TEXT_TASKS.includes(task)) return;
    store.patch({ cloudMode: true });
    if (cloudModeLogged) return;
    cloudModeLogged = true;
    privacy('cloud', 'Cloud mode', 'what you say and type, and your code (no ready on-device model on this computer)');
  }

  async function call<K extends TaskName>(
    task: K, input: TaskIO[K]['in'], opts: AskOpts = {},
  ): Promise<TimedResult<AiResult<TaskIO[K]['out']>>> {
    if (!alive()) return { ok: false, reason: 'disposed' };
    const routing = deps.routing();
    const capMs = opts.capMs ?? routing.onDeviceTimeoutMs + routing.cloudTimeoutMs + 2000;
    // The privacy rule's second lock (the AI layer holds the first): outside cloud mode, a task
    // that carries the candidate's words or code is never allowed off this device.
    const consented = opts.consented === true && opts.deviceOnly !== true;
    const deviceOnly = opts.deviceOnly === true || (PRIVATE_TASKS.includes(task) && !cloudAllowed && !consented);
    const attempt = new AbortController();
    const onAbort = () => attempt.abort();
    controller.signal.addEventListener('abort', onAbort, { once: true });
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    if (opts.signal?.aborted) attempt.abort();
    let settled = false;
    try {
      const clientOpts: ClientOpts = { ...opts.run, signal: attempt.signal };
      if (deviceOnly) clientOpts.deviceOnly = true;
      if (consented) clientOpts.consented = true;
      const onAttempt = opts.onAttempt;
      if (onAttempt) {
        clientOpts.onAttempt = (...info) => {
          // Progress for a call that is over (timed out, withdrawn, disposed) is nobody's news.
          if (settled || attempt.signal.aborted || !alive()) return;
          try {
            onAttempt(...info);
          } catch (err) {
            console.warn(`[session] could not show the progress of ${task}`, err);
          }
        };
      }
      // Promise.resolve().then: a client that throws synchronously still becomes a rejection.
      const pending = Promise.resolve().then(() => deps.ai.run(task, input, clientOpts));
      const result = await timers.withTimeout(pending, capMs);
      settled = true;
      if (!alive()) return { ok: false, reason: 'disposed' };
      // Stop the model working on an answer nobody is waiting for any more.
      if (!result.ok) attempt.abort();
      else if (result.value.source === 'cloud') noteCloudAnswer(task);
      return result;
    } finally {
      settled = true;
      controller.signal.removeEventListener('abort', onAbort);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }

  async function ask<K extends TaskName>(
    task: K, input: TaskIO[K]['in'], opts: AskOpts = {},
  ): Promise<AiResult<TaskIO[K]['out']> | null> {
    const result = await call(task, input, opts);
    if (result.ok) return result.value;
    if (result.reason === 'error') console.warn(`[session] ${task} failed`, result.error);
    return null;
  }

  return {
    deps,
    problem: deps.problem,
    store,
    timers,
    policy,
    memory,
    signal: controller.signal,
    alive,
    live,
    nowSec,
    eventAt() {
      lastAt = Math.max(lastAt, precise ? secAt(timers.now()) : nowSec());
      return lastAt;
    },
    secAt,
    clampAt(sec) {
      lastAt = Math.max(lastAt, sec);
      return lastAt;
    },
    secLeft() {
      const total = store.get().totalSec;
      return total === null ? null : Math.max(0, total - nowSec());
    },
    addLine(init) {
      lineSeq += 1;
      const line: TranscriptLine = {
        id: `l${lineSeq}`,
        t: nowSec(),
        tag: null,
        source: null,
        latencyMs: null,
        hintLevel: null,
        askChip: false,
        typed: false,
        ...init,
      };
      store.update((view) => withLine(view, line));
      return line;
    },
    patchLine(id, patch) {
      store.update((view) => withLinePatch(view, id, patch));
    },
    recent(beforeLineId) {
      const all = store.get().lines;
      const end = beforeLineId === undefined ? -1 : all.findIndex((l) => l.id === beforeLineId);
      const upTo = end < 0 ? all : all.slice(0, end);
      const turns: Turn[] = [];
      for (const line of upTo) {
        if (line.who === 'system' || memory.privateLineIds.has(line.id)) continue;
        turns.push({ who: line.who, text: line.text });
      }
      return turns.slice(-RECENT_TURNS);
    },
    privacy,
    call,
    ask,
    setMic(next) {
      Object.assign(flags, next);
      refreshMic();
    },
    refreshMic,
    thinking() {
      let ended = false;
      thinkingCount += 1;
      refreshMic();
      return () => {
        if (ended) return;
        ended = true;
        thinkingCount -= 1;
        refreshMic();
      };
    },
    waiting() {
      let ended = false;
      waitCount += 1;
      refreshMic();
      return () => {
        if (ended) return;
        ended = true;
        waitCount -= 1;
        refreshMic();
      };
    },
    syncMeter,
    noteCloudVoice,
    abort() {
      controller.abort();
    },
  };
}
