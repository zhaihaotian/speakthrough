// v0.3 session, wave 10, third pass (lead): with a model that never answers, held-over turns must
// not snowball. The hold-over carries at most ONE earlier turn (an unanswered joined turn holds over
// only its own new part), a held-over turn older than 60 s when the next turn closes is not joined,
// and the give-up system line is shown at most once per 20 s.

import { describe, expect, it } from 'vitest';
import { AiMissError } from '@/contracts';
import type { BrainVerdict, PolicyEvent } from '@/contracts';
import { scriptedBrainTurn } from './fixtures/evidenceCoinChange';
import { answered } from './testkit/fakes';
import type { Harness } from './testkit/harness';
import { goTo, setupV3, speak } from './testkit/v3';
import { GIVE_UP_LINE } from './turnFlow';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (h: Harness): TurnEvent[] => h.policy.events.filter((e): e is TurnEvent => e.kind === 'turn');
const systemLines = (h: Harness) => h.view().lines.filter((l) => l.who === 'system').map((l) => l.text);

const A = 'can the amount be zero';
const B = 'are the coins sorted';
const C = 'is a coin ever negative';
const REPLY = 'Yes, the amount can be zero.';

function verdict(heard: string): BrainVerdict {
  const scripted = scriptedBrainTurn(2);
  if (!scripted) throw new Error('the fixture has no scripted brain turn for segment 2');
  return { ...scripted.verdict, heard, say: REPLY, act: 'reply' };
}

/** A hybrid session whose model never answers (a fast miss) and whose policy leaves every turn unanswered. */
function neverAnswered() {
  const h = setupV3('R', { onDevice: 'unavailable' });
  h.policy.briefPatch = { callBrain: true, mustReply: true, maySpeak: true, addressed: true };
  h.ai.on('interviewerTurn', () => { throw new AiMissError('interviewerTurn', 'cloud', 'badOutput', 'no words'); });
  h.policy.onTurn((event) => (event.brain ? { move: 'answer', say: event.brain.verdict.say } : { unanswered: true }));
  return h;
}

async function turnAt(h: Harness, at: number, draft: string): Promise<void> {
  await speak(h, { startedAt: at, endedAt: at + 1, draft });
  await goTo(h, at + 4);
}

describe('wave 10, third pass: a hold-over carries one earlier turn', () => {
  it('three unanswered turns within 20 s: the third reads the second\'s words and not the first\'s; one system line', async () => {
    const h = neverAnswered();
    await h.start();
    await turnAt(h, 10, A);
    await turnAt(h, 16, B);
    await turnAt(h, 22, C);
    const texts = h.ai.callsOf('interviewerTurn').map((c) => c.input.turn.heard);
    expect(texts.at(-1)).toBe(`${B} ${C}`);
    expect(texts.at(-1)).not.toContain(A);
    expect(turnsOf(h).map((t) => t.turn.text)).toEqual([A, A, `${A} ${B}`, `${A} ${B}`, `${B} ${C}`, `${B} ${C}`]);
    expect(systemLines(h)).toEqual([GIVE_UP_LINE]);
  });

  it('a second unanswered turn 5 s later adds no line; a third 25 s after the first line adds one', async () => {
    const h = neverAnswered();
    await h.start();
    await turnAt(h, 10, A);
    await turnAt(h, 15, B);
    expect(systemLines(h)).toEqual([GIVE_UP_LINE]);
    await turnAt(h, 35, C);
    expect(systemLines(h)).toEqual([GIVE_UP_LINE, GIVE_UP_LINE]);
  });

  it('a held-over turn 70 s old when the next turn closes is not joined', async () => {
    const h = neverAnswered();
    let up = false;
    h.ai.on('interviewerTurn', (input) => {
      if (!up) throw new AiMissError('interviewerTurn', 'cloud', 'badOutput', 'no words');
      return answered(verdict(input.turn.heard), { source: 'cloud' });
    });
    await h.start();
    await turnAt(h, 10, A);
    expect(systemLines(h)).toEqual([GIVE_UP_LINE]);
    up = true;
    await turnAt(h, 80, B);
    expect(turnsOf(h).at(-1)?.turn.text).toBe(B);
    expect(h.view().lines.filter((l) => l.who === 'interviewer').map((l) => l.text)).toEqual([REPLY]);
  });
});
