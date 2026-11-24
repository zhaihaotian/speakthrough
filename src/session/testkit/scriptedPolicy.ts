// A scripted interviewer policy for the controller tests: it answers from rules a test sets up
// and remembers every event it was given, in order.

import type { BriefRequest, Decision, Policy, PolicyEvent, PolicyView, TurnBrief, UtteranceInfo } from '@/contracts';

export function decision(partial: Partial<Decision> = {}): Decision {
  return {
    move: 'silent', say: null, rephrase: 'none', effects: [], checks: [], tag: null, note: null,
    askChip: false, hintLevel: null, followUp: null, replayRate: null, ...partial,
  };
}

type Rule = { match: (event: PolicyEvent) => boolean; reply: Partial<Decision>; once: boolean };

/** A policy that answers from a script and remembers every event it was given, in order. */
export class ScriptedPolicy implements Policy {
  readonly events: PolicyEvent[] = [];
  state: PolicyView = {
    checklist: { hintsUsed: 0, stuckSec: 0 },
    phase: 'discussing',
    pending: null,
    hintLevel: 0,
    approach: null,
    complexity: { time: null, space: null },
    edgeIdsCovered: [],
    followUpsAsked: [],
    verbalOnly: false,
    ended: false,
  };
  private readonly rules: Rule[] = [];

  /** Answer every event of this kind with `reply` (later rules win over earlier ones). */
  on(kind: PolicyEvent['kind'], reply: Partial<Decision>, opts: { once?: boolean } = {}): this {
    this.rules.unshift({ match: (e) => e.kind === kind, reply, once: opts.once ?? false });
    return this;
  }

  /** Answer the utterance (or ask) whose text contains `fragment`. */
  onText(fragment: string, reply: Partial<Decision>): this {
    this.rules.unshift({
      match: (e) => (e.kind === 'utterance' && e.info.text.includes(fragment)) || (e.kind === 'ask' && e.text.includes(fragment)),
      reply,
      once: false,
    });
    return this;
  }

  dispatch(event: PolicyEvent): Decision {
    this.events.push(event);
    const index = this.rules.findIndex((rule) => rule.match(event));
    const rule = this.rules[index];
    if (!rule) return decision();
    if (rule.once) this.rules.splice(index, 1);
    return decision(rule.reply);
  }

  view(): PolicyView {
    return this.state;
  }

  // ITER2-STUB(session): make the brief scriptable when the turn path is built.
  readonly briefs: BriefRequest[] = [];

  brief(request: BriefRequest): TurnBrief {
    this.briefs.push(request);
    return {
      callBrain: false, phase: this.state.phase, strictness: 'strict', secLeft: null, pending: null, lastLine: null,
      answersPending: false, addressed: false, mustReply: false, maySpeak: false, covered: [], missing: [],
      nextGoal: null, hint: null, facts: [], fallback: { move: 'silent', say: null }, mandatory: false, failing: null,
    };
  }

  /** Event kinds in order, without the clock ticks. */
  kinds(): PolicyEvent['kind'][] {
    return this.events.filter((e) => e.kind !== 'tick').map((e) => e.kind);
  }

  utterances(): UtteranceInfo[] {
    const out: UtteranceInfo[] = [];
    for (const e of this.events) if (e.kind === 'utterance') out.push(e.info);
    return out;
  }

  count(kind: PolicyEvent['kind']): number {
    return this.events.filter((e) => e.kind === kind).length;
  }
}
