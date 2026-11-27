// Wave 4, the turn side: typed text as its own turn, every line handed to the speaker, and code
// read aloud. Each test names the decision it covers.

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { candidateLines, goTo, setupV3 } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');

describe('decision 4: typed text is its own turn', () => {
  it('decision 4: a turn the VAD opened with no words is discarded, and only the typed turn is left', async () => {
    const h = setupV3();
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 10.2);
    h.actions.say('Can the amount be zero?');
    await h.settle();
    h.speech.voiceOff();
    await goTo(h, 20);
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toEqual(['Can the amount be zero?']);
    expect(candidateLines(h).map((l) => l.text)).toEqual(['Can the amount be zero?']);
  });
});

describe('decision 2: one voice', () => {
  it('every line, Replay included, is handed to the speaker', async () => {
    const h = setupV3();
    h.policy.on('start', { move: 'opening', say: 'Here is the problem. Return the fewest coins.' });
    h.policy.onTurn({ move: 'ack', say: 'Line 11 is `return dp[amount]`.' });
    await h.start();
    h.actions.say('why does it crash');
    await goTo(h, 5);
    h.actions.say('could you repeat that');
    await goTo(h, 10);
    const line = h.view().lines.find((l) => l.who === 'interviewer');
    if (line) h.actions.replay(line.id, 0.75);
    await goTo(h, 15);
    expect(h.speaker.spoken.length).toBeGreaterThanOrEqual(4);
    expect(h.systemLines()).toEqual([]);
  });
});

describe('decision 6: code read aloud', () => {
  it('decision 6: the speaker gets the spoken form of a code span; the transcript keeps the code', async () => {
    const h = setupV3();
    const LINE = 'Line 11, `if dp[amount] == 999999 :`, parses fine. What caused the IndexError on line 10?';
    h.policy.onTurn({ move: 'react', say: LINE });
    await h.start();
    h.actions.say('check line 11');
    await goTo(h, 5);
    expect(h.interviewerLines()).toContain(LINE);
    expect(h.speaker.texts()).toContain('Line 11, if dp of amount equals 999999, parses fine. What caused the IndexError on line 10?');
  });
});
