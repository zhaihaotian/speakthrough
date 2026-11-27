// A scripted interviewer policy for the controller tests: it answers from rules a test sets up
// and remembers every event it was given, in order.

import type { Decision, Policy, PolicyEvent, PolicyView } from '@/contracts';

export function decision(partial: Partial<Decision> = {}): Decision {
  return { move: 'silent', say: null, effects: [], checks: [], tag: null, note: null, hintLevel: null, ...partial };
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
    followUpsAsked: [],
    ended: false,
    lastJudge: null,
  };
  private readonly rules: Rule[] = [];

  /** Answer every event of this kind with `reply` (later rules win over earlier ones). */
  on(kind: PolicyEvent['kind'], reply: Partial<Decision>, opts: { once?: boolean } = {}): this {
    this.rules.unshift({ match: (e) => e.kind === kind, reply, once: opts.once ?? false });
    return this;
  }

  /** Answer the turn whose text contains `fragment`. */
  onText(fragment: string, reply: Partial<Decision>): this {
    this.rules.unshift({ match: (e) => e.kind === 'turn' && e.turn.text.includes(fragment), reply, once: false });
    return this;
  }

  /** Answer every turn event with `reply`, or with what `reply(event)` gives. */
  onTurn(reply: Partial<Decision> | ((event: Extract<PolicyEvent, { kind: 'turn' }>) => Partial<Decision>), opts: { once?: boolean } = {}): this {
    let current: Extract<PolicyEvent, { kind: 'turn' }> | null = null;
    const rule: Rule = {
      match: (e) => {
        if (e.kind !== 'turn') return false;
        current = e;
        return true;
      },
      reply: {},
      once: opts.once ?? false,
    };
    Object.defineProperty(rule, 'reply', {
      get: () => (typeof reply === 'function' ? (current ? reply(current) : {}) : reply),
    });
    this.rules.unshift(rule);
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

  /** The turn events, in order. */
  turns(): Extract<PolicyEvent, { kind: 'turn' }>[] {
    return this.events.filter((e): e is Extract<PolicyEvent, { kind: 'turn' }> => e.kind === 'turn');
  }

  /** Event kinds in order, without the clock ticks. */
  kinds(): PolicyEvent['kind'][] {
    return this.events.filter((e) => e.kind !== 'tick').map((e) => e.kind);
  }

  count(kind: PolicyEvent['kind']): number {
    return this.events.filter((e) => e.kind === kind).length;
  }
}
