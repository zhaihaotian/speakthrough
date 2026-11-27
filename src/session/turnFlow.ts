// The turn pipeline, one state machine (docs/briefs/iter2/session.md, "Ordering"):
//   close → the turn's final text → the interviewer model → 'turn' dispatch,
// one turn at a time, first in first out. Around it:
// - floor {open:true} when a turn opens; floor {open:false} only when no turn is open AND no closed
//   turn is still in the pipeline, after the last turn's dispatch (or its filler discard);
// - a 'judged' (or any other late result) that arrives while a turn is open or in the pipeline is
//   held and dispatched right after that turn's 'turn' (or its filler discard);
// - a turn closed while an interviewer line plays is decided after that line's 'spoken' event
//   (bounded), so the model knows the line was said;
// - lines that have not started playing are dropped before a real turn is decided (outbox).
// The final text arrives outside the serial queue; the model call and the dispatch are one queue job, so the
// model reads the state the dispatch meets. A newer turn that closes while the model is asked about
// this one stops that call (never a failure): the two are then read as one turn.

import type { CandidateTurn, PolicyEvent, TranscriptLine } from '@/contracts';
import type { SessionCore } from './core';
import type { LeadActor, TurnAct } from './lead/actor';
import type { Outbox } from './outbox';
import type { SerialQueue } from './queue';
import type { ClosedTurn } from './turns';
import { CONTINUE_MS, createTurnJoin } from './turnJoin';
import { createSettle } from './turnSettle';
import { isFillerOnly, liveTipAllowed } from './turnText';
import { UNPROMPTED, prompted } from './types';
import type { Origin } from './types';

/** Longest wait for the playing line to end before a closed turn is decided anyway. */
export const PLAYING_WAIT_MS = 6000;
export { CONTINUE_MS };

export interface TurnFlowDeps {
  queue: SerialQueue;
  dispatch(event: PolicyEvent, origin: Origin): Promise<unknown>;
  /** The interviewer model's decision for a closed turn (LeadActor.turn). */
  ask: LeadActor['turn'];
  outbox: Outbox;
  isOpen(): boolean;
  /** The coach's live phrasing tip (already gated here). */
  considerTip(line: TranscriptLine): void;
  /** A how-to-say card for Chinese the candidate spoke. */
  chineseCard(zh: string): void;
}

export interface TurnFlow {
  /** `openedMs`: when the turn began, which can be before its first word. */
  opened(lineId: string, openedMs?: number): void;
  closed(turn: ClosedTurn): void;
  /** Delivers a late result (judged, acted): held while a turn is open or in the pipeline. */
  deliver(make: () => PolicyEvent, origin: Origin): void;
  /**
   * Ask / Ctrl+Enter with no turn open: when the newest line is a turn still in the pipeline (in
   * its hearing window), that turn is answered as if Ask had closed it. False when there is none.
   */
  ask(): boolean;
  /** Closed turns not dispatched yet (the floor is still the candidate's). */
  readonly inPipeline: number;
  /** A turn's decision is being carried out: its reply may still be on the way to the outbox. */
  readonly deciding: boolean;
}

export function createTurnFlow(core: SessionCore, deps: TurnFlowDeps): TurnFlow {
  const { store, policy } = core;
  let inPipeline = 0;
  let deciding = 0;
  let chain: Promise<void> = Promise.resolve();
  const held: { make: () => PolicyEvent; origin: Origin }[] = [];
  /** Closed turns not decided yet, oldest first. */
  const undecided: ClosedTurn[] = [];
  const join = createTurnJoin();
  const settle = createSettle(core, deps);
  /** The turn whose model call is running, and its stop: a newer turn's close stops it. */
  let asking: { turn: ClosedTurn; stop: AbortController } | null = null;

  function markDecided(turn: ClosedTurn): void {
    const i = undecided.indexOf(turn);
    if (i >= 0) undecided.splice(i, 1);
  }

  function push(make: () => PolicyEvent, origin: Origin): void {
    if (!core.live()) return;
    void deps.queue.push(() => deps.dispatch(make(), origin));
  }

  function floor(open: boolean): void {
    push(() => ({ kind: 'floor', at: core.eventAt(), open }), UNPROMPTED);
  }

  /** Releases what waited for the pipeline (inside the current queue job when `now`). */
  async function release(now: boolean): Promise<void> {
    if (inPipeline > 0) return;
    // A turn opened meanwhile: the results wait for it too (released at its close).
    const events = deps.isOpen() ? [] : held.splice(0);
    for (const { make, origin } of events) {
      if (now) await deps.dispatch(make(), origin);
      else push(make, origin);
    }
    if (!deps.isOpen()) {
      if (now) await deps.dispatch({ kind: 'floor', at: core.eventAt(), open: false }, UNPROMPTED);
      else floor(false);
    }
  }

  function removeLine(lineId: string): void {
    store.update((view) => ({ ...view, lines: view.lines.filter((l) => l.id !== lineId) }));
  }

  function lineOf(lineId: string): TranscriptLine | undefined {
    return store.get().lines.find((l) => l.id === lineId);
  }

  async function discard(turn: ClosedTurn): Promise<void> {
    markDecided(turn);
    removeLine(turn.lineId);
    deps.outbox.pump();
  }

  async function run(turn: ClosedTurn): Promise<void> {
    let queued = false;
    try {
      const settled = await settle.settle(turn);
      if (!core.live()) return;
      if (settled === null || isFillerOnly(settled.text)) {
        await discard(turn);
        queued = true;
        inPipeline = Math.max(0, inPipeline - 1);
        await release(false);
        return;
      }
      // A line still playing ends first: its 'spoken' event reaches the policy before this turn.
      await deps.outbox.afterPlaying(PLAYING_WAIT_MS);
      if (!core.live()) return;
      queued = true;
      await deps.queue.push(() => decide(turn, settled.text, settled.lang));
    } catch (err) {
      console.error('[session] a turn could not be handled', err);
      markDecided(turn);
      // It never reached decide's own bookkeeping: give the floor back and release what it held.
      if (!queued) {
        inPipeline = Math.max(0, inPipeline - 1);
        await release(false).catch(() => {});
      }
    } finally {
      // A job dropped by the queue (interview over) never reached its own bookkeeping.
      if (inPipeline > 0 && !core.live()) inPipeline = 0;
    }
  }

  async function decide(turn: ClosedTurn, text: string, lang: CandidateTurn['lang']): Promise<void> {
    let counted = true;
    try {
      if (!core.live()) return;
      markDecided(turn);
      // The candidate went on talking: what was still waiting to be said is not said now. 'dropped'
      // reaches the policy before this turn.
      const dropped = deps.outbox.dropWaiting();
      for (const spoken of dropped) await deps.dispatch({ ...spoken, at: core.clampAt(spoken.at) }, UNPROMPTED);
      if (!core.live()) return;
      // A reply the candidate talked into (wave 7, decision 3) was not said either.
      const yielded = deps.outbox.takeYielded();
      const reading = join.read(turn, text, dropped.length > 0 || yielded);
      const candidate: CandidateTurn = {
        id: turn.lineId, text: reading.text, draft: turn.caption, typed: turn.typed, lang, closedBy: turn.closedBy,
        startedAt: core.secAt(turn.startMs),
      };
      const heardAt = core.secAt(turn.lastVoiceMs);
      // Text typed after this turn (wave 4 decision 4, wave 5 decision 5): this turn's reply cannot
      // play before the typed turn drops it, so a model call would only delay the typed turn.
      const laterWaits = undecided.some((t) => t.typed);
      const stop = new AbortController();
      const mine = { turn, stop };
      asking = mine;
      let got: TurnAct | null = null;
      try {
        if (!laterWaits && !policy.view().ended) {
          got = await deps.ask({ turn: candidate, code: store.get().code, signal: stop.signal });
          if (!core.live()) return;
        }
      } finally {
        if (asking === mine) asking = null;
      }
      // The candidate spoke again: this turn is read with their next one (counted: the finally).
      if (stop.signal.aborted) {
        join.owe(turn, text);
        return;
      }
      const at = core.eventAt();
      join.decided(turn, reading);
      inPipeline -= 1;
      counted = false;
      deciding += 1;
      try {
        await deps.dispatch(
          { kind: 'turn', at, heardAt: Math.min(heardAt, at), turn: candidate, act: got?.act ?? null, latencyMs: got?.latencyMs ?? null },
          prompted(turn.lineId, reading.joined, reading.pauseMs),
        );
      } finally {
        deciding -= 1;
      }
      if (!core.live()) return;
      // The coach's live tip, on the line as it finally reads.
      const line = lineOf(turn.lineId);
      if (line && liveTipAllowed(line)) deps.considerTip(line);
      await release(true);
      deps.outbox.pump();
    } finally {
      if (counted) {
        inPipeline = Math.max(0, inPipeline - 1);
        await release(false);
        deps.outbox.pump();
      }
    }
  }

  return {
    opened(lineId, openedMs) {
      void lineId;
      deps.outbox.turnOpened(openedMs);
      floor(true);
    },
    closed(turn) {
      if (!core.live()) {
        turn.abort();
        return;
      }
      inPipeline += 1;
      undecided.push(turn);
      // A newer turn with words: the model call for the turn before it stops at once. Its own
      // pipeline waits for that turn's job, so it cannot be told any later than here.
      if (asking !== null && asking.turn !== turn && !isFillerOnly(turn.caption)) asking.stop.abort();
      // Unprompted lines that waited for this turn are dropped before it is decided.
      deps.outbox.pump();
      chain = chain.then(() => run(turn));
    },
    deliver(make, origin) {
      if (!core.live()) return;
      if (inPipeline > 0 || deps.isOpen()) held.push({ make, origin });
      else push(make, origin);
    },
    ask() {
      const turn = undecided[undecided.length - 1];
      const last = store.get().lines.findLast((l) => l.who === 'you');
      if (!turn || !last || last.id !== turn.lineId) return false;
      if (turn.closedBy === 'silence' || turn.closedBy === 'cap') turn.closedBy = 'ask';
      return true;
    },
    get inPipeline() {
      return inPipeline;
    },
    get deciding() {
      return deciding > 0;
    },
  };
}
