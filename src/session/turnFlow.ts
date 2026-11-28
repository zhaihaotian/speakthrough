// The turn pipeline, one state machine (docs/briefs/iter2/session.md, "Ordering"):
//   close → the turn's final text → the interviewer model → 'turn' dispatch,
// one turn at a time, first in first out. Around it:
// - floor {open:true} when a turn opens; floor {open:false} only when no turn is open AND no closed
//   turn is still in the pipeline, after the last turn's dispatch (or the discard of a turn with no words);
// - a 'judged' (or any other late result) that arrives while a turn is open or in the pipeline is
//   held and dispatched right after that turn's 'turn' (or its discard);
// - a turn closed while an interviewer line plays is decided after that line's 'spoken' event
//   (bounded), so the model knows the line was said;
// - lines that have not started playing are dropped before a real turn is decided (outbox).
// The final text arrives outside the serial queue; the model call and the dispatch are one queue job, so the
// model reads the state the dispatch meets. A newer turn that closes while the model is asked about
// this one stops that call (never a failure): the two are then read as one turn.
// Ask after the newest turn got no reply (the call failed, or the model stayed silent) asks the
// model about that turn again as one closed by Ask: the same call and dispatch, no new line. A
// scripted line (a time warning) is no reply to it, and a cough just before Ask does not swallow it.

import type { CandidateTurn, PolicyEvent, TranscriptLine } from '@/contracts';
import type { SessionCore } from './core';
import type { LeadActor, TurnAct } from './lead/actor';
import type { Outbox } from './outbox';
import type { SerialQueue } from './queue';
import type { ClosedTurn } from './turns';
import { CONTINUE_MS, createTurnJoin } from './turnJoin';
import { createSettle } from './turnSettle';
import { liveTipAllowed } from './turnText';
import { UNPROMPTED, prompted } from './types';
import type { Origin } from './types';

/** Longest wait for the playing line to end before a closed turn is decided anyway. */
export const PLAYING_WAIT_MS = 6000;
export { CONTINUE_MS };

/** The model call was stopped by a newer turn. */
const STOPPED = Symbol('stopped');

/** A turn the policy was told about: the turn, what it was told, and when the turn was heard. */
interface Decided {
  turn: ClosedTurn;
  candidate: CandidateTurn;
  heardAt: number;
}

export interface TurnFlowDeps {
  queue: SerialQueue;
  dispatch(event: PolicyEvent, origin: Origin): Promise<unknown>;
  /** The interviewer model's decision for a closed turn (LeadActor.turn). */
  ask: LeadActor['turn'];
  outbox: Outbox;
  isOpen(): boolean;
  /** A turn is open and the engine has heard words in it. */
  openHasWords(): boolean;
  /** The coach's live phrasing tip (already gated here). */
  considerTip(line: TranscriptLine): void;
  /** A how-to-say card for Chinese the candidate spoke. */
  chineseCard(zh: string): void;
  /** The interviewer is speaking, or a model call is in flight. */
  interviewerBusy(): boolean;
  /** What askable() reads changed without the view changing. */
  changed(): void;
}

export interface TurnFlow {
  /** `openedMs`: when the turn began, which can be before its first word. */
  opened(lineId: string, openedMs?: number): void;
  closed(turn: ClosedTurn): void;
  /** Delivers a late result (judged, acted): held while a turn is open or in the pipeline. */
  deliver(make: () => PolicyEvent, origin: Origin): void;
  /**
   * A wordless turn (a cough) was let go unheard: the results held for it go out now. It never
   * took the floor, so no floor event is sent.
   */
  dropped(): void;
  /**
   * Ask / Ctrl+Enter with no turn open: when the newest line is a turn still in the pipeline (in
   * its hearing window), that turn is answered as if Ask had closed it. When the newest candidate
   * line was decided and no line in the model's words came after it, and the interviewer is neither
   * thinking nor speaking, the model is asked about that turn again, closed by Ask. False when neither.
   */
  ask(): boolean;
  /**
   * ask() would do something now, or would once the open turn is closed by Ask when it has no words
   * (a cough: heard empty, it is discarded and the turn that got no reply is asked about again).
   */
  askable(): boolean;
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
  /** The last turn the policy was told about, as it was told. */
  let lastDecided: Decided | null = null;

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
    deps.changed();
  }

  /** The newest closed turn, when it still waits for its decision and is the newest candidate line. */
  function waitingTurn(): ClosedTurn | null {
    const turn = undecided[undecided.length - 1];
    const last = store.get().lines.findLast((l) => l.who === 'you');
    return turn && last && last.id === turn.lineId ? turn : null;
  }

  /**
   * The last decided turn when Ask may ask about it again: it is the newest candidate line, no line
   * in the model's own words came after it, and nothing else is under way. A scripted line (a time
   * warning) is no reply to the turn; the scripted wrap-up question waits for a new turn instead.
   * A turn open without words (a cough) is not in the way: Ask closes it, and a turn closed by Ask
   * that is heard empty asks about this one (run()).
   */
  function unanswered(): Decided | null {
    if (!lastDecided || deps.openHasWords() || deciding > 0 || !deps.outbox.idle || deps.interviewerBusy()) return null;
    const { ended, pending } = policy.view();
    if (ended || pending === 'selfAssess') return null;
    const lines = store.get().lines.filter((l) => l.open !== true);
    const i = lines.findLastIndex((l) => l.who === 'you');
    if (lines[i]?.id !== lastDecided.turn.lineId || lines.slice(i + 1).some((l) => l.who === 'interviewer' && l.words === 'brain')) return null;
    return lastDecided;
  }

  /** Asks the model again about the turn that got no reply; false when there is none. */
  function askAgainIfUnanswered(): boolean {
    const prev = inPipeline === 0 ? unanswered() : null;
    if (!prev || !core.live()) return false;
    // Counted like a closed turn: other lines wait for it, and late results are held until its dispatch.
    inPipeline += 1;
    void deps.queue.push(() => askAgain(prev));
    deps.changed();
    return true;
  }

  /** The model's decision for `candidate`; STOPPED when a newer turn stopped the call. */
  async function callModel(turn: ClosedTurn, candidate: CandidateTurn): Promise<TurnAct | null | typeof STOPPED> {
    const stop = new AbortController();
    const mine = { turn, stop };
    asking = mine;
    try {
      const got = await deps.ask({ turn: candidate, code: store.get().code, signal: stop.signal });
      return stop.signal.aborted ? STOPPED : got;
    } finally {
      if (asking === mine) asking = null;
    }
  }

  /** The 'turn' dispatch: the turn leaves the pipeline count as its decision is carried out. */
  async function tell(turn: ClosedTurn, candidate: CandidateTurn, got: TurnAct | null, heardAt: number, origin: Origin): Promise<void> {
    const at = core.eventAt();
    inPipeline -= 1;
    deciding += 1;
    try {
      await deps.dispatch(
        { kind: 'turn', at, heardAt: Math.min(heardAt, at), turn: candidate, act: got?.act ?? null, latencyMs: got?.latencyMs ?? null },
        origin,
      );
    } finally {
      deciding -= 1;
    }
    lastDecided = { turn, candidate, heardAt };
  }

  /** Gives the floor back after a job that never reached tell(). */
  async function uncount(): Promise<void> {
    inPipeline = Math.max(0, inPipeline - 1);
    await release(false);
    deps.outbox.pump();
  }

  async function run(turn: ClosedTurn): Promise<void> {
    let queued = false;
    try {
      const settled = await settle.settle(turn);
      if (!core.live()) return;
      if (settled === null || settled.text.trim() === '') {
        await discard(turn);
        queued = true;
        inPipeline = Math.max(0, inPipeline - 1);
        await release(false);
        // Ask closed a turn with no words in it (a cough just before Ask): that Ask was for the
        // turn that got no reply. Words in the caption were the candidate's: their Ask was for them.
        // A failed hearing (null) may have missed new words, and its note asks them to say it again.
        if (settled !== null && turn.closedBy === 'ask' && turn.caption.trim() === '') askAgainIfUnanswered();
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
      // Text typed after this turn (wave 4 decision 4, wave 5 decision 5): this turn's reply cannot
      // play before the typed turn drops it, so a model call would only delay the typed turn.
      const laterWaits = undecided.some((t) => t.typed);
      const got = laterWaits || policy.view().ended ? null : await callModel(turn, candidate);
      if (!core.live()) return;
      // The candidate spoke again: this turn is read with their next one (counted: the finally).
      if (got === STOPPED) {
        join.owe(turn, text);
        return;
      }
      join.decided(turn, reading);
      counted = false;
      await tell(turn, candidate, got, core.secAt(turn.lastVoiceMs), prompted(turn.lineId, reading.joined, reading.pauseMs));
      if (!core.live()) return;
      // The coach's live tip, on the line as it finally reads.
      const line = lineOf(turn.lineId);
      if (line && liveTipAllowed(line)) deps.considerTip(line);
      await release(true);
      deps.outbox.pump();
    } finally {
      if (counted) await uncount();
      deps.changed();
    }
  }

  /**
   * Ask after no reply: the model is asked about the last decided turn again, closed by Ask. The
   * turn keeps its line, its place in the model's transcript and its coach tip; only the decision
   * is new.
   */
  async function askAgain(prev: Decided): Promise<void> {
    let counted = true;
    try {
      // A new turn, or a line on its way, came while this job waited: there is nothing to ask again.
      if (!core.live() || unanswered() !== prev) return;
      const candidate: CandidateTurn = { ...prev.candidate, closedBy: 'ask' };
      const got = await callModel(prev.turn, candidate);
      // The candidate spoke again: their new turn is answered instead (counted: the finally).
      if (!core.live() || got === STOPPED) return;
      counted = false;
      await tell(prev.turn, candidate, got, prev.heardAt, prompted(prev.turn.lineId));
      if (!core.live()) return;
      await release(true);
      deps.outbox.pump();
    } finally {
      if (counted) await uncount();
      deps.changed();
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
      if (asking !== null && asking.turn !== turn && turn.caption.trim() !== '') asking.stop.abort();
      // Unprompted lines that waited for this turn are dropped before it is decided.
      deps.outbox.pump();
      chain = chain.then(() => run(turn));
      deps.changed();
    },
    dropped() {
      if (!core.live() || inPipeline > 0 || deps.isOpen()) return;
      for (const { make, origin } of held.splice(0)) push(make, origin);
    },
    deliver(make, origin) {
      if (!core.live()) return;
      if (inPipeline > 0 || deps.isOpen()) held.push({ make, origin });
      else push(make, origin);
    },
    ask() {
      const turn = waitingTurn();
      if (turn) {
        if (turn.closedBy === 'silence' || turn.closedBy === 'cap') turn.closedBy = 'ask';
        return true;
      }
      return askAgainIfUnanswered();
    },
    askable() {
      return waitingTurn() !== null || (inPipeline === 0 && unanswered() !== null);
    },
    get inPipeline() {
      return inPipeline;
    },
    get deciding() {
      return deciding > 0;
    },
  };
}
