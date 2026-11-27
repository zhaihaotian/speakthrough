// Fix wave 3, the turn side: when a turn closes, a turn without words, and the interviewer's voice.
// Each test names the verifier finding (TT-*, ACC-*) or the lead's decision it covers.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import type { PolicyEvent } from '@/contracts';
import { candidateLines, goTo, setupV3, speak } from './testkit/v3';
import { AFTER_PLAYBACK_MS, WORDLESS_CLOSE_MS } from './turns';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const floorsOf = (events: PolicyEvent[]) => events.filter((e): e is Extract<PolicyEvent, { kind: 'floor' }> => e.kind === 'floor');
const FLOOR = DEFAULT_ROUTING.floor;
const POLL_SEC = 0.15;

describe('TT-M2: the silence clock runs from the last voice', () => {
  const cases = [
    { ending: 'addressed', text: 'can I assume the coins are positive', closeMs: FLOOR.addressedMs },
    { ending: 'complete', text: 'I will use a table of size amount plus one', closeMs: FLOOR.completeMs },
    { ending: 'dangling', text: 'so we fill the table with', closeMs: FLOOR.danglingMs },
  ] as const;
  for (const c of cases) {
    it(`TT-M2: ${c.ending} ending closes ${c.closeMs} ms after the last voice`, async () => {
      const h = setupV3();
      h.policy.onTurn({ move: 'ack', say: 'Okay.' });
      await h.start();
      await speak(h, { startedAt: 10, endedAt: 12, text: c.text });
      await goTo(h, 25);
      const [turn] = turnsOf(h.policy.events);
      expect(turn?.turn.draft).toBe(c.text);
      expect(turn?.at).toBeGreaterThanOrEqual(12 + c.closeMs / 1000);
      expect(turn?.at).toBeLessThanOrEqual(12 + c.closeMs / 1000 + POLL_SEC);
    });
  }
});

describe('TT-M6: a wordless turn (decision 3, the turn side)', () => {
  it(`TT-M6: a turn the VAD opened with no words closes after ${WORDLESS_CLOSE_MS} ms of quiet and is discarded`, async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 10.2);
    h.speech.voiceOff();
    await goTo(h, 10.2 + WORDLESS_CLOSE_MS / 1000 + POLL_SEC);
    expect(h.view().turnOpen).toBe(false);
    // Wave 4 (TT-M6 rest): a noise never counts as the candidate taking the floor.
    expect(floorsOf(h.policy.events).some((e) => e.open)).toBe(false);
    await goTo(h, 20);
    expect(h.policy.count('turn')).toBe(0);
    expect(candidateLines(h)).toHaveLength(0);
  });

  it(`TT-M6: no turn opens by voice alone within ${AFTER_PLAYBACK_MS} ms after a line ends; voice that goes on does open one`, async () => {
    const h = setupV3();
    h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
    h.speaker.auto = false;
    await h.start();
    await goTo(h, 5);
    h.speaker.finish();
    await goTo(h, 5.1);
    // The loudspeaker's tail.
    h.speech.voiceOn();
    await goTo(h, 5.2);
    h.speech.voiceOff();
    await goTo(h, 7);
    expect(floorsOf(h.policy.events)).toHaveLength(0);

    // The candidate starts talking right as a line ends and goes on.
    h.policy.onTurn({ move: 'ack', say: 'Yes, that works.' });
    h.actions.say('Is that okay?');
    await goTo(h, 9);
    expect(h.speaker.playing).toBe(true);
    h.speaker.finish();
    await h.settle();
    h.speech.voiceOn();
    await goTo(h, 9.6);
    expect(h.view().turnOpen).toBe(true);
    h.speech.voiceOff();
  });
});

describe('decisions 1 and 2: the interviewer\'s voice', () => {
  const CODE_LINE = 'How long is `dp` there, and which index on that line reaches past its end?';

  async function session() {
    const h = setupV3();
    h.policy.on('start', { move: 'opening', say: 'Here is the problem. Return the fewest coins.' });
    h.policy.onText('brain', { move: 'react', say: 'Sure: `dp[0]` is zero.', words: 'brain' });
    h.policy.onText('crash', { move: 'react', say: CODE_LINE, words: 'bank' });
    await h.start();
    h.actions.say('why does it crash');
    await goTo(h, 5);
    h.actions.say('a brain question');
    await goTo(h, 15);
    const line = h.view().lines.find((l) => l.who === 'interviewer' && l.text === CODE_LINE);
    if (line) {
      h.actions.replay(line.id);
      h.actions.replay(line.id, 0.75);
    }
    await goTo(h, 20);
    return { h, line };
  }

  it('decision 1: a line that quotes code goes to the voice like any other', async () => {
    const { h } = await session();
    const spoken = h.speaker.spoken;
    expect(spoken.length).toBeGreaterThanOrEqual(5);
    expect(h.speaker.prefetched.length).toBeGreaterThan(0);
  });

  it('decision 2: the speaker never gets a backtick; the transcript keeps them', async () => {
    const { h } = await session();
    for (const s of h.speaker.spoken) expect(s.text).not.toContain('`');
    for (const batch of h.speaker.prefetched) for (const text of batch) expect(text).not.toContain('`');
    expect(h.interviewerLines()).toContain(CODE_LINE);
    expect(h.speaker.texts()).toContain(CODE_LINE.replace(/`/g, ''));
  });
});
