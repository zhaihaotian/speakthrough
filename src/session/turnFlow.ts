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

import type {
  BrainTurn, CandidateTurn, CodeFacts, PolicyEvent, SyntaxCheck, TranscriptLine, Turn, TurnBrief, UtteranceInfo,
} from '@/contracts';
import type { Brain } from './brain';
import { buildCodeFacts } from './codeFacts';
import type { SessionCore } from './core';
import type { Hearing, Heard } from './hearing';
import type { Outbox } from './outbox';
import type { SerialQueue } from './queue';
import type { ClosedTurn } from './turns';
import { cutOff } from '@/shared/cutOff';
import { hasHan, isFillerOnly, langOf, liveTipAllowed, wordsDiffer } from './turnText';
import { UNPROMPTED, prompted } from './types';
import type { Origin } from './types';
import type { Classifier } from './utterances';

/** Longest wait for runner.check before the syntax counts as unknown. */
export const CHECK_CAP_MS = 300;
/** Without an audio model, Chinese in the draft waits this long for the Translator before the turn goes on. */
export const TRANSLATE_WAIT_MS = 3000;
/** Longest wait for the playing line to end before a closed turn is briefed anyway. */
export const PLAYING_WAIT_MS = 6000;
/**
 * A spoken turn that starts this soon after the last one closed continues it when that one stopped
 * mid-sentence (wave 6, decision 1) or its reply was dropped because the candidate went on talking
 * (decision 4): the policy and the brain read the two parts as one text.
 */
export const CONTINUE_MS = 5000;

export interface TurnFlowDeps {
  queue: SerialQueue;
  dispatch(event: PolicyEvent, origin: Origin): Promise<void>;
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
  /** The last turn the policy decided, with the text it read (the transcript keeps each part). */
  let lastDecided: { text: string; closedMs: number; typed: boolean } | null = null;

  /** The text the policy reads for this turn: joined to the last one when it continues it. */
  function readText(turn: ClosedTurn, text: string, droppedReply: boolean): string {
    const prev = lastDecided;
    if (!prev || prev.typed || turn.typed || turn.startMs - prev.closedMs > CONTINUE_MS) return text;
    return cutOff(prev.text) || droppedReply ? `${prev.text} ${text}` : text;
  }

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

  async function hear(turn: ClosedTurn): Promise<Heard | null> {
    if (turn.typed || turn.noAudio || turn.byTyping === true || !deps.hearing.enabled()) {
      turn.attempt?.abort();
      return null;
    }
    if (turn.attempt) return turn.attempt.result;
    const hearing = core.deps.routing().hearing;
    const spent = turn.lastSpecStartMs === null ? 0 : turn.closedMs - turn.lastSpecStartMs;
    const left = hearing.deadlineMs - Math.max(0, spent);
    if (left <= 0) return null;
    return deps.hearing.start({ fromMs: turn.startMs, toMs: turn.lastVoiceMs, voiceMs: turn.lastVoiceMs },
      { speculative: false, deadlineMs: left }).result;
  }

  /** The text the policy reads, with the line updated to match. */
  async function settleText(turn: ClosedTurn, heard: Heard | null): Promise<{ text: string; lang: CandidateTurn['lang'] }> {
    const draft = turn.draft;
    if (heard) {
      const changed = wordsDiffer(heard.text, draft);
      core.patchLine(turn.lineId, {
        text: heard.text, stage: 'heard', heardBy: heard.source, lang: heard.lang,
        heardAs: changed || heard.lang !== 'en' ? draft : null,
      });
      if (heard.lang !== 'en') deps.chineseCard(heard.original ?? draft, heard.text);
      return { text: heard.text, lang: heard.lang };
    }
    if (!turn.typed && hasHan(draft)) {
      // No audio model (or it missed): the Translator, briefly; never drop the Chinese.
      const lang = langOf(draft);
      const translation = deps.translate(draft);
      // A turn closed by typing does not keep the typed turn waiting (wave 5, decision 5).
      const quick = turn.byTyping === true ? null : await timers.withTimeout(translation, TRANSLATE_WAIT_MS);
      if (quick?.ok && quick.value) {
        core.patchLine(turn.lineId, { text: quick.value, stage: 'heard', heardBy: null, lang, heardAs: draft });
        deps.chineseCard(draft, quick.value);
        return { text: quick.value, lang };
      }
      core.patchLine(turn.lineId, { lang });
      deps.chineseCard(draft, null, translation);
      return { text: draft, lang };
    }
    return { text: draft, lang: 'en' };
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

  /**
   * The recent lines for a continued turn (lead, conversation request 3): the brain reads the joined
   * text as the turn, so the candidate lines it already holds are not listed again before it.
   */
  function recentFor(lineId: string, read: string, text: string): Turn[] {
    const turns = recent(lineId);
    if (read === text) return turns;
    while (turns.length > 0 && turns[turns.length - 1]?.who === 'you' && read.includes(turns[turns.length - 1]?.text ?? '')) turns.pop();
    return turns;
  }

  function safeBrief(request: Parameters<typeof policy.brief>[0]): TurnBrief | null {
    try {
      return policy.brief(request);
    } catch (err) {
      console.warn('[session] the policy could not write a brief', err);
      return null;
    }
  }

  /** The brain's repaired words stand in for a draft that hearing did not replace. */
  function useVerdictHeard(lineId: string, turn: CandidateTurn, brain: BrainTurn | null): void {
    const line = lineOf(lineId);
    const heard = brain?.verdict.heard?.trim() ?? '';
    if (!brain || !line || turn.typed || heard === '') return;
    if ((line.stage ?? 'draft') !== 'draft' || (line.lang ?? 'en') !== 'en') return;
    if (!wordsDiffer(heard, turn.draft)) return;
    core.patchLine(lineId, {
      text: heard, stage: 'heard', heardAs: turn.draft, heardBy: brain.engine === 'cloud' ? 'cloud' : 'on_device',
    });
  }

  async function discard(turn: ClosedTurn): Promise<void> {
    briefed(turn);
    removeLine(turn.lineId);
    deps.outbox.pump();
  }

  async function run(turn: ClosedTurn): Promise<void> {
    let queued = false;
    try {
      let heard = await hear(turn);
      if (!core.live()) return;
      // Ask was pressed for this turn: hearing that finds only filler must not swallow the request,
      // so the recogniser's words stand.
      if (heard && turn.closedBy === 'ask' && isFillerOnly(heard.text) && !isFillerOnly(turn.draft)) heard = null;
      const { text, lang } = await settleText(turn, heard);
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
        lastDecided = null;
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
      const read = readText(turn, text, dropped.length > 0);
      const info = dropped.length > 0 || read !== text ? await layer1(turn.lineId, read) : first;
      if (!core.live()) return;

      const code = store.get().code;
      const facts: CodeFacts = buildCodeFacts({ text: read, code, judgedCode: deps.judgedCode(), syntax: await syntax(code) });
      if (!core.live()) return;
      const candidate: CandidateTurn = {
        id: turn.lineId, text: read, draft: turn.draft, typed: turn.typed, lang, closedBy: turn.closedBy,
        startedAt: core.secAt(turn.startMs), info,
      };
      const heardAt = core.secAt(turn.lastVoiceMs);
      const brief = safeBrief({ at: core.eventAt(), heardAt: Math.min(heardAt, core.eventAt()), turn: candidate, facts });
      let brain: BrainTurn | null = null;
      // Typed text closed after this turn (wave 4 decision 4, wave 5 decision 5): this turn's reply
      // cannot play before the typed turn's brief drops it, so a brain call would only delay the
      // typed turn. A later spoken turn may still be filler or English help (flow-review m1),
      // which drops nothing: this turn keeps its brain then.
      const laterWaits = turn.byTyping === true || unbriefed.some((t) => t.typed);
      if (brief?.callBrain && deps.brain.next !== 'rules' && !laterWaits) {
        brain = await deps.brain.call({ brief, turn: candidate, code, recent: recentFor(turn.lineId, read, text) });
        if (!core.live()) return;
      }
      // A continued turn: the brain's `heard` covers the earlier part too, which has its own line.
      if (read === text) useVerdictHeard(turn.lineId, candidate, brain);
      // The tip reads the final text: hearing's, or the brain's repair (which sets heardAs).
      const line = lineOf(turn.lineId);
      if (line && liveTipAllowed(line)) deps.considerTip(line, info);
      const at = core.eventAt();
      lastDecided = { text: read, closedMs: turn.closedMs, typed: turn.typed };
      inPipeline -= 1;
      counted = false;
      deciding += 1;
      try {
        await deps.dispatch({ kind: 'turn', at, heardAt: Math.min(heardAt, at), turn: candidate, facts, brain }, prompted(turn.lineId, read));
      } finally {
        deciding -= 1;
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
