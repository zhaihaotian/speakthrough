// One brain attempt on one engine (split out of brain.ts). Wave 10, decision 3: a cloud attempt for
// a turn whose words could be said is hedged: when the request has not answered after
// routing.brain.hedgeAfterMs, the same request is sent again, ending at the same deadline; the
// first good answer wins and the other request is stopped. However many requests an attempt sends,
// it is one outcome (one miss at most) and one privacy row. A caller's signal stops the attempt at
// once (an 'aborted' outcome, never a miss), even when the client does not honour it.

import { AiAbortedError, AiMissError } from '@/contracts';
import type { BrainEngine, BrainNotes, BrainTurn, CandidateTurn, MissReason, TurnBrief, Turn } from '@/contracts';
import type { SessionCore } from './core';

export type AttemptOutcome = { turn: BrainTurn } | { miss: MissReason | 'aborted' };

export interface BrainInput {
  brief: TurnBrief;
  turn: CandidateTurn;
  code: string;
  recent: Turn[];
  /** Wave 10b: a later attempt for the same turn: the last words and why they were not used. */
  retry?: { say: string | null; why: string };
  /** Wave 12, S1: the last attempt for this turn. */
  final?: boolean;
}

/** One request's outcome, and whether the request left this device (it needs a privacy row). */
interface Sent {
  outcome: AttemptOutcome;
  sent: boolean;
}

/** Of two failed requests, the outcome the attempt reports: the one that says most about the engine. */
function worse(a: AttemptOutcome, b: AttemptOutcome): AttemptOutcome {
  const rank = (o: AttemptOutcome): number => {
    if ('turn' in o) return 0;
    if (o.miss === 'quota' || o.miss === 'offline') return 4;
    if (o.miss === 'unavailable' || o.miss === 'refused') return 3;
    if (o.miss === 'aborted') return 1;
    return 2;
  };
  return rank(b) > rank(a) ? b : a;
}

export function createBrainRequest(core: SessionCore, notes: BrainNotes) {
  const { deps, timers } = core;

  function privacyRow(engine: BrainEngine): void {
    if (engine === 'cloud') core.privacy('cloud', 'Interviewer turn', 'your words + code + test results');
    else core.privacy('device', 'Interviewer turn', 'your words + code');
  }

  /** Resolves when `signal` aborts (never, without one). */
  function abortedBy(signal: AbortSignal | undefined): Promise<'aborted'> {
    return new Promise((resolve) => {
      if (!signal) return;
      if (signal.aborted) resolve('aborted');
      else signal.addEventListener('abort', () => resolve('aborted'), { once: true });
    });
  }

  /** One request with its own stop; `signal` (the caller's) stops it too. */
  function send(engine: BrainEngine, deadlineMs: number, input: BrainInput, signal: AbortSignal | undefined) {
    const stop = new AbortController();
    const onAbort = () => stop.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) stop.abort();
    const started = timers.now();
    const call = core.call('interviewerTurn', {
      notes,
      brief: input.brief,
      code: input.code,
      recent: input.recent,
      turn: { draft: input.turn.draft, heard: input.turn.text, typed: input.turn.typed, lang: input.turn.lang },
      // A hedged second request of the same attempt sends this same input.
      ...(input.retry ? { retry: input.retry } : {}),
      ...(input.final === true ? { final: true } : {}),
    }, { capMs: deadlineMs + 500, signal: stop.signal, run: { engines: [engine], deadlineMs } });
    const result: Promise<Sent> = Promise.race([call, abortedBy(stop.signal)]).then((r) => {
      signal?.removeEventListener('abort', onAbort);
      // Stopped by the caller or by the other request's win: the request had left.
      if (r === 'aborted') return { outcome: { miss: 'aborted' as const }, sent: true };
      return classify(engine, r, started);
    });
    return { stop, result };
  }

  function classify(engine: BrainEngine, result: Awaited<ReturnType<typeof core.call<'interviewerTurn'>>>, started: number): Sent {
    if (result.ok) {
      return { outcome: { turn: { verdict: result.value.value, engine, latencyMs: result.value.latencyMs ?? timers.now() - started } }, sent: true };
    }
    // Cut off by End: the request was already on its way, so the privacy log still lists it.
    if (result.reason === 'disposed') return { outcome: { miss: 'aborted' }, sent: true };
    if (result.reason === 'timeout') return { outcome: { miss: 'timeout' }, sent: true };
    const err = result.error;
    if (err instanceof AiAbortedError) return { outcome: { miss: 'aborted' }, sent: true };
    const reason: MissReason = err instanceof AiMissError ? err.reason : 'error';
    // Refused before any request: offline (the runner checks first), or an engine that is not here.
    const sentNothing = reason === 'unavailable' || reason === 'refused' || (reason === 'offline' && !deps.online());
    if (!(err instanceof AiMissError)) console.warn('[session] the interviewer brain failed', err);
    return { outcome: { miss: reason }, sent: !sentNothing };
  }

  /** The first good answer of two requests; when both fail, the worse miss. */
  async function firstGood(a: ReturnType<typeof send>, b: ReturnType<typeof send>): Promise<Sent> {
    const tagged = [a.result.then((r) => ({ r, own: a, other: b })), b.result.then((r) => ({ r, own: b, other: a }))];
    const first = await Promise.race(tagged);
    if ('turn' in first.r.outcome) {
      first.other.stop.abort();
      return { outcome: first.r.outcome, sent: true };
    }
    const second = await first.other.result;
    if ('turn' in second.outcome) return { outcome: second.outcome, sent: true };
    return { outcome: worse(first.r.outcome, second.outcome), sent: first.r.sent || second.sent };
  }

  /**
   * One attempt on `engine` within `deadlineMs`. `hedge`: a cloud request not answered after
   * routing.brain.hedgeAfterMs is sent once more, ending at the same deadline.
   */
  async function attempt(
    engine: BrainEngine, deadlineMs: number, input: BrainInput, opts: { hedge: boolean; signal?: AbortSignal },
  ): Promise<AttemptOutcome> {
    const hedgeAfterMs = deps.routing().brain.hedgeAfterMs;
    const started = timers.now();
    const first = send(engine, deadlineMs, input, opts.signal);
    let done: Sent;
    if (engine === 'cloud' && opts.hedge && hedgeAfterMs > 0 && hedgeAfterMs < deadlineMs) {
      const early = await timers.withTimeout(first.result, hedgeAfterMs);
      if (early.ok) done = early.value;
      else if (opts.signal?.aborted || !core.alive()) done = await first.result;
      else done = await firstGood(first, send(engine, Math.max(1, deadlineMs - (timers.now() - started)), input, opts.signal));
    } else {
      done = await first.result;
    }
    if (done.sent) privacyRow(engine);
    return done.outcome;
  }

  return { attempt };
}
