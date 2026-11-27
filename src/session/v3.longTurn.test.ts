// A long turn through the real session: its text is frozen in parts at pauses while the candidate
// talks on, no hearing call holds more than maxClipMs of audio, and End stops every call still out.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import type { PolicyEvent } from '@/contracts';
import { FREEZE_AFTER_MS } from './liveHearing';
import { goTo, setupV3, talk } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');

const PART = 'first we make a table of the fewest coins for every amount up to the target starting from zero';

describe('a long turn', () => {
  it.each(['nano', 'whisper'] as const)('%s: heard in frozen parts; the text is all of it, in order; no call over maxClipMs', async (speechEngine) => {
    const h = setupV3({ speechEngine });
    await h.start();
    await goTo(h, 10);
    // About 40 s of speech with a short pause every ~5 s.
    const parts: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const words = PART.split(' ').slice(0, 15).map((w) => `${w}${i}`).join(' ');
      parts.push(words);
      await talk(h, h.engine, words);
      await h.clock.advance(400);
    }
    await h.clock.advance(5000);
    const [turn] = turnsOf(h.policy.events);
    expect(turn?.turn.text).toBe(parts.join(' '));
    const calls = h.engine.calls;
    for (const c of calls) expect(c.to - c.from).toBeLessThanOrEqual(DEFAULT_ROUTING.hearing.maxClipMs);
    // Frozen parts are final hearings made while the turn was still open.
    const frozen = calls.filter((c) => c.opts?.speculative !== true);
    expect(frozen.length).toBeGreaterThanOrEqual(Math.floor(40_000 / FREEZE_AFTER_MS[speechEngine]) - 1);
  });

  it('End with a long turn open stops the calls still out and keeps what the caption showed', async () => {
    const h = setupV3();
    h.policy.on('endPressed', { effects: ['finish'] });
    await h.start();
    await goTo(h, 10);
    await talk(h, h.engine, PART);
    h.speech.voiceOn();
    h.engine.gate = new Promise(() => {});
    await h.clock.advance(2000);
    h.actions.end();
    h.actions.end();
    await h.settle();
    expect(h.view().status).not.toBe('live');
    expect(h.view().lines.find((l) => l.who === 'you')).toMatchObject({ text: PART, open: false });
    expect(h.engine.calls.at(-1)?.opts?.signal?.aborted).toBe(true);
  });
});
