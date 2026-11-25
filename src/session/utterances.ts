// The path from "the candidate said something" to a policy decision: classify on-device, match
// the approach when one was described, then dispatch. Everything goes through one serial queue so
// the policy sees events in the order they happened, however long each classification takes.

import type {
  ApproachMatch, ApproachQuality, Decision, PolicyEvent, PolicyView, TaskIO, TranscriptLine, UtteranceCategory,
  UtteranceInfo,
} from '@/contracts';
import { UTTERANCE_CATEGORIES } from '@/contracts';
import { isMostlyChinese } from './coach';
import type { Coach } from './coach';
import type { SessionCore } from './core';
import type { Effects } from './effects';
import type { SerialQueue } from './queue';
import { UNPROMPTED, prompted } from './types';
import type { Origin, Ports } from './types';

export type Classified = TaskIO['classifyUtterance']['out'];

// When classification gives nothing usable, stay quiet and offer the chip: a wrongly assumed
// question would make the interviewer interrupt.
const UNSURE: Classified = { category: 'unsure', also: [], time: null, space: null, edgeIds: [] };

export interface Pipeline extends Ports {
  /** A finished utterance, spoken or typed. */
  utterance(text: string, typed: boolean): void;
  /** Ctrl+Enter (latest candidate line) or the chip under a line. */
  ask(lineId?: string): void;
  /** The one-second clock. At most one tick waits in the queue. */
  tick(): void;
}

function isCategory(value: unknown): value is UtteranceCategory {
  return typeof value === 'string' && (UTTERANCE_CATEGORIES as readonly string[]).includes(value);
}

const QUALITIES: readonly ApproachQuality[] = ['optimal', 'better', 'brute', 'wrong', 'unclear'];

function isQuality(value: unknown): value is ApproachQuality {
  return typeof value === 'string' && (QUALITIES as readonly string[]).includes(value);
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

export interface Classifier {
  /** Classifies one candidate text; `ruleOnly` (v0.3 layer 1): the rules only, no model. */
  classify(lineId: string, text: string, opts?: { ruleOnly?: boolean }): Promise<Classified>;
  /** Which known approach the text describes. */
  matchApproach(lineId: string, text: string, opts?: { ruleOnly?: boolean }): Promise<ApproachMatch>;
}

export function createClassifier(core: SessionCore): Classifier {
  const { policy, problem, store } = core;

  function isCoding(view: PolicyView): boolean {
    if (view.phase === 'coding' || view.phase === 'afterDone' || view.phase === 'followUp') return true;
    return store.get().code.trim() !== problem.starterCode.trim();
  }

  function clean(raw: Classified | undefined): Classified {
    if (!raw || !isCategory(raw.category)) return UNSURE;
    const known = new Set(problem.hidden.edgeCases.map((e) => e.id));
    return {
      category: raw.category,
      also: [...new Set(strings(raw.also).filter(isCategory))].filter((c) => c !== raw.category),
      time: typeof raw.time === 'string' && raw.time.trim() !== '' ? raw.time : null,
      space: typeof raw.space === 'string' && raw.space.trim() !== '' ? raw.space : null,
      edgeIds: [...new Set(strings(raw.edgeIds).filter((id) => known.has(id)))],
    };
  }

  return {
    async classify(lineId, text, opts = {}) {
      const result = await core.ask('classifyUtterance', {
        utterance: text,
        recent: core.recent(lineId),
        pending: policy.view().pending,
        coding: isCoding(policy.view()),
        edgeCases: problem.hidden.edgeCases.map(({ id, label, keywords }) => ({ id, label, keywords })),
      }, opts.ruleOnly ? { run: { ruleOnly: true } } : {});
      return clean(result?.value);
    },
    async matchApproach(lineId, text, opts = {}) {
      const result = await core.ask('classifyApproach', {
        utterance: text,
        recent: core.recent(lineId),
        approaches: problem.hidden.approaches.map(({ id, name, summary, tier, keywords }) => ({ id, name, summary, tier, keywords })),
      }, opts.ruleOnly ? { run: { ruleOnly: true } } : {});
      const id: unknown = result?.value?.id;
      const quality: unknown = result?.value?.quality;
      if (!isQuality(quality)) return { id: null, quality: 'unclear' };
      const known = typeof id === 'string' && problem.hidden.approaches.some((a) => a.id === id);
      return { id: known ? id : null, quality };
    },
  };
}

export function createPipeline(args: {
  core: SessionCore;
  queue: SerialQueue;
  coach: Coach;
  effects: () => Effects;
}): Pipeline {
  const { core, queue, coach } = args;
  const { memory, policy, store } = core;
  let tickQueued = false;

  async function dispatch(event: PolicyEvent, origin: Origin): Promise<Decision | null> {
    if (!core.live()) return null;
    const before = policy.view();
    const decision = policy.dispatch(event);
    // What the interviewer waits for may have changed, and with it what the pill shows.
    core.refreshMic();
    await args.effects().carryOut({ event, decision, origin, before });
    return decision;
  }

  function enqueue(make: () => PolicyEvent, origin: Origin): void {
    if (!core.live()) return;
    void queue.push(() => dispatch(make(), origin));
  }

  const classifier = createClassifier(core);

  async function handle(line: TranscriptLine): Promise<void> {
    if (!core.live()) return;
    const out = await classifier.classify(line.id, line.text);
    if (!core.live()) return;

    if (out.category === 'howToSay') {
      // A request for English help is between the candidate and the coach: the interviewer does
      // not hear it, and the line stays out of AI context and out of any upload.
      memory.privateLineIds.add(line.id);
      core.patchLine(line.id, { tag: 'English help' });
      coach.explain(line.text).catch((err: unknown) => { console.warn('[session] English help failed', err); });
      return;
    }

    // Only now is it known what kind of line this was: the coach looks at explanations, not at
    // questions or requests. It works on its own time and never holds the interviewer up.
    coach.consider(line, out);

    const approach = out.category === 'approach' || out.also.includes('approach')
      ? await classifier.matchApproach(line.id, line.text)
      : null;
    if (!core.live()) return;
    const info: UtteranceInfo = {
      text: line.text,
      category: out.category,
      also: out.also,
      approach,
      time: out.time,
      space: out.space,
      edgeIds: out.edgeIds,
    };
    // `heardAt` is when the candidate said it (the transcript line's time); `at` is now, which is
    // later whenever the queue or the classifier took a while.
    const at = core.eventAt();
    await dispatch({ kind: 'utterance', at, heardAt: Math.min(line.t, at), info }, prompted(line.id, line.text));
  }

  return {
    dispatch,
    enqueue,
    utterance(raw, typed) {
      const text = raw.trim();
      if (text === '' || !core.live()) return;
      if (isMostlyChinese(text)) {
        // Chinese in the message box is a request for English help, not something for the
        // interviewer: it stays with the coach, and out of the transcript, the policy and the models.
        coach.zhText(text).catch((err: unknown) => { console.warn('[session] English help failed', err); });
        return;
      }
      // The line shows at once; what it was taken as (the tag) follows when classification is done.
      const line = core.addLine({ who: 'you', text, typed });
      void queue.push(() => handle(line));
    },
    ask(lineId) {
      if (!core.live()) return;
      const lines = store.get().lines;
      const mine = (l: TranscriptLine) => l.who === 'you' && !memory.privateLineIds.has(l.id);
      const line = lineId === undefined ? lines.findLast(mine) : lines.find((l) => l.id === lineId && mine(l));
      if (!line) return;
      core.patchLine(line.id, { askChip: false });
      void queue.push(async () => {
        // By the time this runs the line may already have been answered as a plain question.
        if (memory.answeredLineIds.has(line.id)) return;
        await dispatch({ kind: 'ask', at: core.eventAt(), text: line.text }, prompted(line.id, line.text));
      });
    },
    tick() {
      if (tickQueued || !core.live()) return;
      tickQueued = true;
      void queue.push(async () => {
        tickQueued = false;
        await dispatch({ kind: 'tick', at: core.eventAt() }, UNPROMPTED);
      });
    },
  };
}
