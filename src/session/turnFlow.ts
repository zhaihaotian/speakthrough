// v0.3: the turn pipeline, one state machine (docs/briefs/iter2/session.md, "Ordering"):
//   close → hearing → layer-1 info + code facts → brief → brain → 'turn' dispatch,
// one turn at a time, first in first out. Around it:
// - floor {open:true} when a turn opens; floor {open:false} only when no turn is open AND no closed
//   turn is still in the pipeline, after the last turn's dispatch (or its filler discard);
// - a 'judged' (or 'reviewed', or any other late result) that arrives while a turn is open or in
//   the pipeline is held and dispatched right after that turn's 'turn' (or its filler discard);
// - a turn closed while an interviewer line plays is briefed after that line's 'spoken' event
//   (bounded), so the brief knows the line was said;
// - lines that have not started playing are dropped before a real turn's brief (outbox).
// Hearing runs outside the serial queue; everything from the classification to the dispatch is one
// queue job, so the brief is written against the state the dispatch meets.
// Wave 10, decision 3: in hybrid mode layer 1 may not word a reply while a model can be asked
// (`rulesMaySpeak: false`). A decision the policy leaves `unanswered` says nothing and changes
// nothing; the session asks the brain again for the same turn, routing.brain.attempts in all, with
// "the interviewer is thinking" kept on. After the last: one system line (GIVE_UP_LINE), nothing
// said, and the candidate's next turn is read with this one. A newer turn that closes with words
// stops the attempts (and a silent turn's single request) at once: never a miss, the turn is owed.
// Wave 12: every attempt has a fresh brief; the last one calls the model with `final: true` and
// dispatches with `finalAttempt: true` (S1). A decided turn's line takes the brain's reading
// (`verdict.heard`) when it is plausible, keeping the on-device text in `heardLocal` (S2).

import type {
  BrainTurn, CandidateTurn, CodeFacts, Decision, PolicyEvent, SyntaxCheck, TranscriptLine, Turn, TurnBrief, UtteranceInfo,
} from '@/contracts';
import type { Brain } from './brain';
import { buildCodeFacts } from './codeFacts';
import type { SessionCore } from './core';
import type { Hearing } from './hearing';
import type { Outbox } from './outbox';
import type { SerialQueue } from './queue';
import type { ClosedTurn } from './turns';
import { CONTINUE_MS, createTurnJoin, withoutJoinedParts } from './turnJoin';
import { GIVE_UP_LINE, NO_ANSWER_LINE, OFFLINE_LINE, WHY_MISSED, WHY_SILENT, giveUpNotes } from './turnAnswerLines';
import { createSettle } from './turnSettle';
import { isFillerOnly, liveTipAllowed } from './turnText';
import { UNPROMPTED, prompted } from './types';
import type { Origin } from './types';
import type { Classifier } from './utterances';

/** Longest wait for runner.check before the syntax counts as unknown. */
export const CHECK_CAP_MS = 300;
export { TRANSLATE_WAIT_MS } from './turnSettle';
/** Longest wait for the playing line to end before a closed turn is briefed anyway. */
export const PLAYING_WAIT_MS = 6000;
export { CONTINUE_MS };
export { GIVE_UP_LINE, NO_ANSWER_LINE, OFFLINE_LINE, SYSTEM_LINE_GAP_MS, WHY_MISSED, WHY_SILENT } from './turnAnswerLines';

export interface TurnFlowDeps {
  queue: SerialQueue;
  /** The decision is returned when the caller has it (a turn's `unanswered` matters, wave 10). */
  dispatch(event: PolicyEvent, origin: Origin): Promise<Decision | null | void>;
  hearing: Hearing;
  brain: Brain;
  outbox: Outbox;
  classifier: Classifier;
  isOpen(): boolean;
  /** The coach's live phrasing tip (already gated here). */
  considerTip(line: TranscriptLine, info: CandidateTurn['info']): void;
  /** A how-to-say card for Chinese the candidate spoke: shows at once, English filled in when known. */
  chineseCard(zh: string, english: string | null, later?: Promise<string | null>): void;
  /** "How do you say …": the coach answers, the interviewer never hears it. */
  explain(text: string): void;
  /** The Translator for Chinese in the draft (no audio model): English or null. */
  translate(zh: string): Promise<string | null>;
  /** The code of the last judged version, or null. */
  judgedCode(): string | null;
  /** Keeps "the interviewer is thinking" on until the returned function runs (wave 10 attempts). */
  holdThinking?(): () => void;
  /** A turn with words is open: the candidate is talking (wave 10: the attempts stop for it). */
  talking?(): boolean;
  /** Lead mode: the model reads the turn; the layer-1 rule classifiers are not run on it. */
  lead?: boolean;
}

export interface TurnFlow {
  /** `openedMs`: when the turn began, which can be before its first word. */
  opened(lineId: string, openedMs?: number): void;
  closed(turn: ClosedTurn): void;
  /** Delivers a late result (judged, reviewed, run): held while a turn is open or in the pipeline. */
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
  const { timers, store, policy } = core;
  let inPipeline = 0;
  let deciding = 0;
  let chain: Promise<void> = Promise.resolve();
  const held: { make: () => PolicyEvent; origin: Origin }[] = [];
  /** Closed turns not briefed yet, oldest first. */
  const unbriefed: ClosedTurn[] = [];
  const join = createTurnJoin();
  const settle = createSettle(core, deps);
  /**
   * The turn whose brain call is running and its stop. `stoppable`: a newer turn's close stops it
   * (a turn that needs no reply, or a later attempt); a first attempt for a reply runs on, and its
   * reply is dropped by the newer turn's brief as before (wave 10).
   */
  let asking: { turn: ClosedTurn; stop: AbortController; stoppable: boolean } | null = null;
  const giveUp = giveUpNotes(() => timers.now(), (line) => core.addLine({ who: 'system', text: line }));

  function briefed(turn: ClosedTurn): void {
    const i = unbriefed.indexOf(turn);
    if (i >= 0) unbriefed.splice(i, 1);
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

  async function syntax(code: string): Promise<SyntaxCheck | null> {
    const checked = await timers.withTimeout(Promise.resolve().then(() => core.deps.runner.check(code)), CHECK_CAP_MS);
    return checked.ok ? checked.value : null;
  }

  function recent(lineId: string): Turn[] {
    const all = store.get().lines;
    const end = all.findIndex((l) => l.id === lineId);
    const before = end < 0 ? all : all.slice(0, end);
    const turns: Turn[] = [];
    for (const line of before) {
      if (line.who === 'system' || core.memory.privateLineIds.has(line.id)) continue;
      turns.push({ who: line.who, text: line.text });
    }
    return turns.slice(-core.deps.routing().brain.recentLines);
  }

  function recentFor(lineId: string, read: string, text: string): Turn[] {
    return withoutJoinedParts(recent(lineId), read, text);
  }

  function safeBrief(request: Parameters<typeof policy.brief>[0]): TurnBrief | null {
    try {
      return policy.brief(request);
    } catch (err) {
      console.warn('[session] the policy could not write a brief', err);
      return null;
    }
  }

  async function discard(turn: ClosedTurn): Promise<void> {
    briefed(turn);
    removeLine(turn.lineId);
    deps.outbox.pump();
  }

  async function run(turn: ClosedTurn): Promise<void> {
    let queued = false;
    try {
      let heard = await settle.hear(turn);
      if (!core.live()) return;
      // Ask was pressed for this turn: hearing that finds only filler must not swallow the request,
      // so the recogniser's words stand.
      if (heard && turn.closedBy === 'ask' && isFillerOnly(heard.text) && !isFillerOnly(turn.draft)) heard = null;
      const { text, lang } = await settle.settleText(turn, heard);
      if (!core.live()) return;
      if (isFillerOnly(text)) {
        await discard(turn);
        queued = true;
        inPipeline = Math.max(0, inPipeline - 1);
        await release(false);
        return;
      }
      // A line still playing ends first: its 'spoken' event reaches the policy before this brief.
      await deps.outbox.afterPlaying(PLAYING_WAIT_MS);
      if (!core.live()) return;
      queued = true;
      await deps.queue.push(() => decide(turn, text, lang));
    } catch (err) {
      console.error('[session] a turn could not be handled', err);
      briefed(turn);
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

  /** Layer 1 (rule-only): the category, and the approach when the turn talks about one. */
  async function layer1(lineId: string, text: string): Promise<UtteranceInfo> {
    if (deps.lead === true) return { text, category: 'thinking', also: [], approach: null, time: null, space: null, edgeIds: [] };
    const cls = await deps.classifier.classify(lineId, text, { ruleOnly: true });
    const info: UtteranceInfo = {
      text, category: cls.category, also: cls.also, approach: null, time: cls.time, space: cls.space, edgeIds: cls.edgeIds,
    };
    if (info.category === 'approach' || info.also.includes('approach')) {
      info.approach = await deps.classifier.matchApproach(lineId, text, { ruleOnly: true });
    }
    return info;
  }

  async function decide(turn: ClosedTurn, text: string, lang: CandidateTurn['lang']): Promise<void> {
    let counted = true;
    try {
      if (!core.live()) return;
      briefed(turn);
      const first = await layer1(turn.lineId, text);
      if (!core.live()) return;
      if (first.category === 'howToSay') {
        join.forget();
        // A request for English help is between the candidate and the coach (as in iteration 1). For
        // the outbox it is like filler: a reply still waiting plays after it, it is not dropped.
        core.memory.privateLineIds.add(turn.lineId);
        core.patchLine(turn.lineId, { tag: 'English help' });
        deps.explain(text);
        return;
      }
      // The candidate went on talking: what was still waiting to be said is not said now. 'dropped'
      // reaches the policy before the brief, so an owed reply makes this turn mustReply; the turn is
      // then classified again against the policy's state without the dropped line (its pending ask).
      const dropped = deps.outbox.dropWaiting();
      for (const spoken of dropped) await deps.dispatch({ ...spoken, at: core.clampAt(spoken.at) }, UNPROMPTED);
      if (!core.live()) return;
      // A reply the candidate talked into (wave 7, decision 3) was not said either.
      const yielded = deps.outbox.takeYielded();
      const reading = join.read(turn, text, dropped.length > 0 || yielded, deps.outbox.goOnEndedMs());
      const { text: read, joined } = reading;
      const info = dropped.length > 0 || yielded || read !== text ? await layer1(turn.lineId, read) : first;
      if (!core.live()) return;

      const code = store.get().code;
      const facts: CodeFacts = buildCodeFacts({ text: read, code, judgedCode: deps.judgedCode(), syntax: await syntax(code) });
      if (!core.live()) return;
      const candidate: CandidateTurn = {
        id: turn.lineId, text: read, draft: turn.draft, typed: turn.typed, lang, closedBy: turn.closedBy,
        startedAt: core.secAt(turn.startMs), info,
      };
      const heardAt = core.secAt(turn.lastVoiceMs);
      const briefNow = (): TurnBrief | null => safeBrief({ at: core.eventAt(), heardAt: Math.min(heardAt, core.eventAt()), turn: candidate, facts });
      const opening = briefNow();
      // Typed text closed after this turn (wave 4 decision 4, wave 5 decision 5): this turn's reply
      // cannot play before the typed turn's brief drops it, so a brain call would only delay the
      // typed turn. A later spoken turn may still be filler or English help (flow-review m1),
      // which drops nothing: this turn keeps its brain then. Layer 1 words that reply (it is
      // dropped, and the typed turn owes it).
      const laterWaits = turn.byTyping === true || unbriefed.some((t) => t.typed);
      /** Layer 1 words the reply: no model can be asked (every engine gone for good), or it is dropped anyway. */
      const rulesMay = () => laterWaits || !deps.brain.modelAskable();
      const asks = opening?.callBrain === true && !laterWaits;
      const tries = rulesMay() || !asks ? 1 : Math.max(1, core.deps.routing().brain.attempts);
      const stop = new AbortController();
      const needsNoReply = opening !== null && !opening.mustReply && !opening.maySpeak;
      const mine = { turn, stop, stoppable: needsNoReply };
      asking = mine;
      const unhold = tries > 1 ? deps.holdThinking?.() : undefined;
      const recentTurns = recentFor(turn.lineId, read, text);
      /** What the model is told on a later attempt (wave 10b): its last words and why they were not used. */
      let retry: { say: string | null; why: string } | undefined;
      let tipped = false;
      /** The coach's live tip, once per turn, on the line as it finally reads (S2's reading included). */
      const tipOnce = () => {
        if (tipped) return;
        tipped = true;
        const line = lineOf(turn.lineId);
        if (line && liveTipAllowed(line)) deps.considerTip(line, info);
      };
      try {
        for (let n = 1; n <= tries; n += 1) {
          // Wave 12, S1: every attempt has a fresh brief (the policy may allow a hint rung for the
          // next attempt), and the last one is final: the model and the policy know it.
          const brief = n === 1 ? opening : briefNow() ?? opening;
          const finalAttempt = n === tries || deps.brain.offlineOnly();
          let brain: BrainTurn | null = null;
          mine.stoppable = needsNoReply || n > 1;
          if (brief && asks && deps.brain.nextFor(brief, n > 1) !== 'rules') {
            brain = await deps.brain.call({
              brief, turn: candidate, code, recent: recentTurns, again: n > 1, signal: stop.signal,
              ...(retry ? { retry } : {}), ...(finalAttempt ? { final: true } : {}),
            });
            if (!core.live()) return;
          }
          // Read after the call: it can find the last engine gone, and layer 1 then words the reply.
          const rulesMaySpeak = rulesMay();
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
          let decision: Decision | null | void;
          try {
            decision = await deps.dispatch(
              { kind: 'turn', at, heardAt: Math.min(heardAt, at), turn: candidate, facts, brain, rulesMaySpeak, finalAttempt },
              prompted(turn.lineId, read, joined, { pauseMs: reading.pauseMs, afterOffer: reading.afterOffer }),
            );
          } finally {
            deciding -= 1;
          }
          if (!core.live()) return;
          if (decision?.unanswered !== true) {
            // Wave 12, S2: a decided turn's line reads as the brain heard it (a continued turn: the
            // brain's `heard` covers the earlier part too, which has its own line).
            if (read === text) settle.useVerdictHeard(turn.lineId, candidate, brain);
            tipOnce();
            break;
          }
          // Unanswered: the policy took nothing from the turn; it is back in the pipeline.
          inPipeline += 1;
          counted = true;
          // The candidate is talking (or a newer turn has words): no more attempts, no system line.
          if (stop.signal.aborted || deps.talking?.() === true || unbriefed.length > 0) {
            tipOnce();
            join.owe(turn, text);
            return;
          }
          // Offline with no device brain: a second attempt would fail as fast (lead, wave 10).
          const offline = deps.brain.offlineOnly();
          if (n === tries || offline) {
            tipOnce();
            join.owe(turn, text);
            giveUp(offline ? OFFLINE_LINE : brain ? NO_ANSWER_LINE : GIVE_UP_LINE);
            return;
          }
          const words = brain && brain.verdict.act !== 'silent' ? brain.verdict.say ?? null : null;
          retry = { say: words, why: decision.unansweredWhy ?? (brain ? WHY_SILENT : WHY_MISSED) };
        }
      } finally {
        if (asking === mine) asking = null;
        unhold?.();
      }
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
      if (!core.live()) return;
      if (!turn.typed && isFillerOnly(turn.draft)) {
        turn.attempt?.abort();
        void discard(turn).then(() => release(false));
        return;
      }
      inPipeline += 1;
      unbriefed.push(turn);
      // A newer turn with words: the brain attempts for the turn before it stop at once (wave 10).
      // Its own pipeline waits for that turn's job, so it cannot be told any later than here.
      if (asking !== null && asking.turn !== turn && asking.stoppable) asking.stop.abort();
      // Unprompted lines that waited for this turn are dropped before its brief is queued.
      deps.outbox.pump();
      chain = chain.then(() => run(turn));
    },
    deliver(make, origin) {
      if (!core.live()) return;
      if (inPipeline > 0 || deps.isOpen()) held.push({ make, origin });
      else push(make, origin);
    },
    ask() {
      const turn = unbriefed[unbriefed.length - 1];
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
