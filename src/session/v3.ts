// The turn path for one session (assembler, live hearing, the interviewer model, outbox, Chinese
// help), and the parts of the view it keeps current (interviewer, turnOpen, askable).

import type { PolicyEvent } from '@/contracts';
import type { Coach } from './coach';
import type { LeadActor } from './lead/actor';
import { buildVocabulary } from './codeFacts';
import type { SessionCore } from './core';
import { createHearing } from './hearing';
import { createOutbox } from './outbox';
import type { Outbox } from './outbox';
import type { SerialQueue } from './queue';
import { createTurnFlow } from './turnFlow';
import type { TurnFlow } from './turnFlow';
import { createTurns } from './turns';
import type { Turns } from './turns';
import { UNPROMPTED } from './types';
import type { Origin } from './types';
import type { Voice } from './voice';
import { createZhFlow } from './zhFlow';
import type { ZhFlow } from './zhFlow';

/**
 * The words to listen for are rebuilt from the live code at most this often: a new list makes the
 * Nano engine build a new hearing session, so it must not change with every keystroke.
 */
export const VOCABULARY_EVERY_MS = 20_000;

export interface V3 {
  readonly turns: Turns;
  readonly flow: TurnFlow;
  readonly outbox: Outbox;
  readonly zh: ZhFlow;
  /** Inside the Start click, after speech.start(). */
  start(): void;
  /** The editor changed: the vocabulary follows, at most every VOCABULARY_EVERY_MS. */
  codeChanged(): void;
  /** The interview is over: stops the turn path. `keep`: words still on show go into the transcript. */
  closing(keep: boolean): void;
  stop(): void;
}

export function createV3(core: SessionCore, parts: {
  voice: Voice;
  coach: Coach;
  queue: SerialQueue;
  dispatch(event: PolicyEvent, origin: Origin): Promise<unknown>;
  lead: LeadActor;
}): V3 {
  const { deps, store, timers } = core;
  let vocabulary = buildVocabulary(store.get().problem, store.get().code);
  let vocabularyAt = Number.NEGATIVE_INFINITY;
  let cancelRebuild: (() => void) | null = null;

  const hearing = createHearing(core);
  // "The interviewer is thinking" while the model works on a closed turn: one count, so two
  // overlapping calls never flicker it off between them.
  let thinkingHolds = 0;
  async function ask(args: Parameters<LeadActor['turn']>[0]) {
    thinkingHolds += 1;
    store.patch({ interviewer: { thinking: true } });
    const done = core.thinking();
    try {
      return await parts.lead.turn(args);
    } finally {
      done();
      thinkingHolds -= 1;
      if (core.alive() && thinkingHolds === 0) store.patch({ interviewer: { thinking: false } });
    }
  }

  let flowRef: TurnFlow | null = null;
  let turnsRef: Turns | null = null;
  const outbox = createOutbox(core, parts.voice, {
    openTurn: () => {
      if (!turnsRef?.isOpen) return 'none';
      return turnsRef.hasWords ? 'words' : 'wordless';
    },
    inPipeline: () => (flowRef?.inPipeline ?? 0) > 0,
    deciding: () => flowRef?.deciding ?? false,
    quietMs: () => turnsRef?.quietMs() ?? Number.POSITIVE_INFINITY,
    tell: (event) => {
      void parts.queue.push(() => parts.dispatch({ ...event, at: core.clampAt(event.at) }, UNPROMPTED));
    },
  });
  const turns: Turns = createTurns(core, parts.voice, hearing, {
    opened: (lineId, openedMs) => flowRef?.opened(lineId, openedMs),
    closed: (turn) => flowRef?.closed(turn),
    dropped: () => flowRef?.dropped(),
  }, () => vocabulary);
  turnsRef = turns;
  const zh = createZhFlow(core, { hearing, turns, voice: parts.voice, vocabulary: () => vocabulary });
  const flow = createTurnFlow(core, {
    queue: parts.queue,
    dispatch: parts.dispatch,
    ask,
    outbox,
    isOpen: () => turns.isOpen,
    openHasWords: () => turns.hasWords,
    considerTip: (line) => parts.coach.consider(line),
    chineseCard: (text) => zh.card(text),
    interviewerBusy: () => parts.voice.speaking || parts.lead.busy,
    changed: syncAskable,
  });
  flowRef = flow;
  // Ask / Ctrl+Enter with no turn open goes to the turn flow: a turn closed by silence just before
  // is answered as closed by Ask, and one that got no reply is asked about again (controller:
  // turns.ask()). An open turn is closed by Ask even with no words yet: a word whose caption is
  // still on the way is heard; heard empty, the turn flow asks again about the one with no reply.
  const closeByAsk = turns.ask.bind(turns);
  turns.ask = () => closeByAsk() || flow.ask();

  store.patch({ interviewer: { thinking: false }, turnOpen: false, askable: false });
  // The Ask button follows what Ask reads: the view (lines, the open turn, thinking, speaking) and
  // what the turn flow reports through changed(). An open turn lights it only once it has words: a
  // cough alone gives Ask nothing to answer.
  const unsubscribe = store.subscribe(syncAskable);

  function syncAskable(): void {
    if (core.alive()) store.patch({ askable: core.live() && (turns.hasWords || flow.askable()) });
  }

  function rebuildVocabulary(): void {
    cancelRebuild = null;
    vocabulary = buildVocabulary(store.get().problem, store.get().code);
    vocabularyAt = timers.now();
  }

  return {
    turns, flow, outbox, zh,
    start() {
      rebuildVocabulary();
      // The Nano engine's hearing session is built now, with the words of the first turns, so the
      // first caption does not pay for it.
      if (deps.speechEngine === 'nano') {
        const { title, statement } = deps.problem;
        void deps.ai.prepareInterview?.({ title, statement, vocabulary }).catch((err: unknown) => {
          console.warn('[session] could not prepare the hearing session', err);
        });
      }
      turns.listen();
    },
    codeChanged() {
      if (cancelRebuild || !core.live()) return;
      const wait = vocabularyAt + VOCABULARY_EVERY_MS - timers.now();
      if (wait <= 0) rebuildVocabulary();
      else cancelRebuild = timers.after(wait, rebuildVocabulary);
    },
    closing(keep) {
      turns.closing(keep);
      zh.dispose();
      outbox.shutdown();
      cancelRebuild?.();
      cancelRebuild = null;
    },
    stop() {
      unsubscribe();
      turns.dispose();
      zh.dispose();
    },
  };
}
