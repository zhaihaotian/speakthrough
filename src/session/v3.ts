// v0.3 wiring: builds the turn path (assembler, hearing, brain, outbox, pipeline, Chinese help) for
// one session and keeps the v0.3 parts of the view (interviewer, turnOpen, zh, audio) current.
// The controller uses it when SessionDeps.interviewMode is 'hybrid'.

import type { Decision, InterviewerView, PolicyEvent } from '@/contracts';
import { createBrain } from './brain';
import type { Brain } from './brain';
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
import type { Classifier } from './utterances';
import type { Voice } from './voice';
import { createZhFlow } from './zhFlow';
import type { ZhFlow } from './zhFlow';

/** The recogniser's phrase list is rebuilt from the live code at most this often. */
export const PHRASES_EVERY_MS = 20_000;

export interface V3 {
  readonly turns: Turns;
  readonly flow: TurnFlow;
  readonly outbox: Outbox;
  readonly zh: ZhFlow;
  readonly brain: Brain;
  /** Inside the Start click, before speech.start(). */
  start(): void;
  /** The editor changed: the phrase list follows, at most every PHRASES_EVERY_MS. */
  codeChanged(): void;
  /** The interview is over: stops the turn path. `keep`: words still held go into the transcript. */
  closing(keep: boolean): void;
  stop(): void;
}

export function isV3(mode: unknown): boolean {
  return mode === 'hybrid';
}

function safely(what: string, fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.warn(`[session] could not ${what}`, err);
  }
}

export function createV3(core: SessionCore, parts: {
  voice: Voice;
  coach: Coach;
  queue: SerialQueue;
  classifier: Classifier;
  dispatch(event: PolicyEvent, origin: Origin): Promise<Decision | null | void>;
  /** Lead mode: the model interviewer's brain replaces the rule-supervised one. */
  lead?: LeadActor | null;
}): V3 {
  const { deps, store, timers } = core;
  const unsubs: (() => void)[] = [];
  let vocabulary = buildVocabulary(store.get().problem, store.get().code);
  let phrasesAt = Number.NEGATIVE_INFINITY;
  let cancelPhrases: (() => void) | null = null;

  function setInterviewer(patch: Partial<InterviewerView>): void {
    store.update((view) => {
      const current = view.interviewer ?? { mode: deps.interviewMode ?? null, thinking: false, engine: 'rules', lastSwitch: null };
      return { ...view, interviewer: { ...current, ...patch } };
    });
  }

  const hearing = createHearing(core, { vocabulary: () => vocabulary });
  const rawBrain = parts.lead?.brain ?? createBrain(core, setInterviewer);
  // "The interviewer is thinking" while the brain works on a closed turn, and through the attempts
  // for a turn the policy left unanswered (wave 10): one count, so it never flickers off between.
  let thinkingHolds = 0;
  function holdThinking(): () => void {
    thinkingHolds += 1;
    setInterviewer({ thinking: true });
    const done = core.thinking();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      done();
      thinkingHolds -= 1;
      if (core.alive()) setInterviewer(thinkingHolds === 0 ? { thinking: false, engine: rawBrain.engine } : { engine: rawBrain.engine });
    };
  }
  const brain: Brain = {
    get engine() {
      return rawBrain.engine;
    },
    nextFor: (brief, again) => rawBrain.nextFor(brief, again),
    modelAskable: () => rawBrain.modelAskable(),
    offlineOnly: () => rawBrain.offlineOnly(),
    notes: rawBrain.notes,
    deviceMayRun: rawBrain.deviceMayRun,
    async call(args) {
      const release = holdThinking();
      try {
        return await rawBrain.call(args);
      } finally {
        release();
      }
    },
  };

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
  });
  turnsRef = turns;
  const zh = createZhFlow(core, { coach: parts.coach, hearing, turns, vocabulary: () => vocabulary });
  const flow = createTurnFlow(core, {
    queue: parts.queue,
    dispatch: parts.dispatch,
    hearing,
    brain,
    outbox,
    classifier: parts.classifier,
    isOpen: () => turns.isOpen,
    considerTip: (line, info) => parts.coach.consider(line, info),
    explain: (text) => {
      parts.coach.explain(text).catch((err: unknown) => { console.warn('[session] English help failed', err); });
    },
    chineseCard: (zhText, english, later) => zh.card(zhText, english, later),
    translate: (text) => zh.translate(text),
    judgedCode: () => core.memory.judgedCodeSeen,
    holdThinking,
    talking: () => turns.isOpen && turns.hasWords,
    ...(parts.lead ? { lead: true } : {}),
  });
  flowRef = flow;
  // Ask / Ctrl+Enter just after a turn closed by silence (its hearing window) asks for a reply to
  // that turn, not a second 'ask' event that its own brief would drop (controller: turns.ask()).
  const closeByAsk = turns.ask.bind(turns);
  turns.ask = () => closeByAsk() || flow.ask();

  store.patch({
    interviewer: { mode: deps.interviewMode ?? null, thinking: false, engine: rawBrain.engine, lastSwitch: null },
    turnOpen: false,
    zh: readZh(),
    audio: deps.speech.audio ?? { capture: 'off', trackFed: false, punctuation: false, reason: null },
  });

  function readZh() {
    try {
      return deps.zh.readiness();
    } catch {
      return { state: 'idle' } as const;
    }
  }

  function setPhrases(): void {
    cancelPhrases = null;
    vocabulary = buildVocabulary(store.get().problem, store.get().code);
    phrasesAt = timers.now();
    safely('set the speech phrases', () => deps.speech.setPhrases(vocabulary));
  }

  return {
    turns, flow, outbox, zh, brain,
    start() {
      safely('warm up Chinese help', () => deps.zh.warmUp());
      setPhrases();
      if (brain.deviceMayRun && deps.ai.prepareInterview) {
        const prepare = deps.ai.prepareInterview.bind(deps.ai);
        Promise.resolve().then(() => prepare(brain.notes))
          .catch((err: unknown) => { console.warn('[session] could not prepare the on-device interviewer', err); });
      }
      safely('follow Chinese help', () => {
        unsubs.push(deps.zh.onReadiness((r) => { if (core.alive()) store.patch({ zh: r }); }));
      });
      safely('follow the audio path', () => {
        unsubs.push(deps.speech.on('audio', (path) => { if (core.alive()) store.patch({ audio: path }); }));
      });
      turns.listen();
    },
    codeChanged() {
      if (cancelPhrases || !core.live()) return;
      const wait = phrasesAt + PHRASES_EVERY_MS - timers.now();
      if (wait <= 0) setPhrases();
      else cancelPhrases = timers.after(wait, setPhrases);
    },
    closing(keep) {
      turns.closing(keep);
      outbox.shutdown();
      cancelPhrases?.();
      cancelPhrases = null;
    },
    stop() {
      turns.dispose();
      zh.dispose();
      for (const off of unsubs.splice(0)) off();
    },
  };
}
