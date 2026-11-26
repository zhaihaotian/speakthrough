// Lead (retest 2 replay): a follow-up line that waited for the floor while the candidate kept
// talking is replaced when the policy carries the follow-up into a reply. The old line is taken
// back without a 'spoken' event, so the candidate never hears two follow-up questions.
import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import type { SessionCore } from './core';
import { createOutbox } from './outbox';
import type { OutLine } from './outboxTypes';
import type { Voice } from './voice';

type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;

function setup() {
  const told: Spoken[] = [];
  let t = 0;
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
  // The candidate keeps the floor: no unprompted line may start.
  const outbox = createOutbox(core, voice, { openTurn: () => 'words', inPipeline: () => false, quietMs: () => 0, tell: (e) => told.push(e) });
  return { outbox, told };
}

const line = (move: OutLine['move'], text: string, unprompted: boolean): OutLine => ({
  move, text, words: 'bank', source: 'bank', latencyMs: null, hintLevel: null, unprompted, localOnly: false, protect: false,
});

describe('outbox.withdraw', () => {
  it('takes back the waiting lines of one move, resolves them dropped, and tells the policy nothing', async () => {
    const { outbox, told } = setup();
    const old = outbox.push(line('followUp', 'Let\'s try one more. Suppose the lines had to be k apart?', true));
    const other = outbox.push(line('ack', 'Okay.', true));
    expect(outbox.withdraw('followUp')).toBe(1);
    await expect(old).resolves.toBe('dropped');
    expect(told).toEqual([]);
    expect(outbox.withdraw('followUp')).toBe(0);
    let settled = false;
    void other.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
  });

  it('never takes back a protected or closing line', () => {
    const { outbox } = setup();
    void outbox.push({ ...line('followUp', 'A protected line.', true), protect: true });
    void outbox.push({ ...line('followUp', 'The closing line.', true), closing: true });
    expect(outbox.withdraw('followUp')).toBe(0);
  });
});
