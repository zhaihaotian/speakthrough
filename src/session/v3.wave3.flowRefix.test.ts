// Fix wave 3 re-review (flow package): a typed turn drops stale unprompted lines on a real clock,
// and the closing line said because time ran out waits for the quiet.

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import type { SessionCore } from './core';
import { createOutbox } from './outbox';
import { goTo, setupV3, talk } from './testkit/v3';
import type { Voice } from './voice';

type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;

describe('minor-2: a typed turn on a clock that moves', () => {
  it('drops the unprompted line that waited before it, although the clock moved between open and close', () => {
    // performance.now() moves between turnOpened() and the typed turn entering the pipeline.
    let t = 0;
    const told: Spoken[] = [];
    let pipeline = false;
    const core = {
      timers: { now: () => (t += 0.25), every: () => () => {}, after: () => () => {} },
      store: { update: () => {} },
      live: () => true,
      alive: () => true,
      secAt: (ms: number) => ms / 1000,
      addLine: () => ({}),
      deps: { routing: () => ({ floor: { unpromptedQuietMs: 2500, unpromptedGiveUpMs: 60_000 } }) },
    } as unknown as SessionCore;
    const voice = { speak: () => new Promise(() => {}) } as unknown as Voice;
    const outbox = createOutbox(core, voice, {
      openTurn: () => 'none', inPipeline: () => pipeline, quietMs: () => 0, tell: (e) => told.push(e),
    });
    void outbox.push({
      move: 'react', text: 'Before you code, can you walk me through your approach?', words: 'bank', source: 'bank',
      latencyMs: null, hintLevel: null, unprompted: true, protect: false,
    });
    outbox.turnOpened();
    pipeline = true;
    outbox.pump();
    expect(told.map((e) => e.outcome)).toEqual(['dropped']);
  });
});

describe('minor-5: the closing line said because time ran out', () => {
  it('waits for the quiet after the candidate stops, like any unprompted line', async () => {
    const h = setupV3();
    const CLOSING = 'We are out of time. Thank you for today.';
    h.routing.floor = { ...h.routing.floor, unpromptedQuietMs: 6000 };
    await h.start();
    await goTo(h, 10);
    await talk(h, h.engine, 'so the loop goes over every amount', 285);
    h.policy.on('tick', { move: 'ack', say: CLOSING, effects: ['finish'], unprompted: true }, { once: true });
    await goTo(h, 16.5);
    expect(h.speaker.texts()).not.toContain(CLOSING);
    await goTo(h, 25);
    expect(h.speaker.texts()).toContain(CLOSING);
    expect(h.view().status).not.toBe('live');
  });
});
