// The one way an event reaches the policy: dispatch, then carry out the decision. Everything goes
// through one serial queue so the policy sees events in the order they happened.

import type { Decision, PolicyEvent } from '@/contracts';
import type { SessionCore } from './core';
import type { Effects } from './effects';
import type { SerialQueue } from './queue';
import { UNPROMPTED } from './types';
import type { Origin, Ports } from './types';

export interface Pipeline extends Ports {
  /** The one-second clock. At most one tick waits in the queue. */
  tick(): void;
}

export function createPipeline(args: { core: SessionCore; queue: SerialQueue; effects: () => Effects }): Pipeline {
  const { core, queue } = args;
  const { policy } = core;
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

  return {
    dispatch,
    enqueue,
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
