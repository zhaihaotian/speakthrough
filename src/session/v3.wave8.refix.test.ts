// Wave 8, session package, review fixes for decision 5 (a line stopped by a sound that was not speech
// is said again). m2: the cough that stopped a question must not be heard as the answer to it (the
// on-device hearing may turn a cough into "Cough."), or the question stays stopped and the policy
// gets noise as the candidate's answer. m1: a Replay is the candidate's own request; a cough must not
// stop it and show "You started talking". Both fail on the code before the fix.

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { answers, build } from './testkit/ownerKit';
import { goTo, setupV3 } from './testkit/v3';
import { BARGE_IN_NOTE } from './voice';

type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;

const PART = 'so I would use dynamic programming with a table for every amount from zero up to the target';

// Wave 10: in hybrid mode layer 1 no longer words a reaction; track S gets a model that agrees with
// layer 1 (ownerKit `echo`), so the subject (the timing of the replies) is unchanged.
describe('m2: the cough that stopped a question is not heard as its answer', () => {
  it('track S, headphones: a cough the device hears as "Cough." 0.3 s into the question; the question is said again in full, the policy never gets "Cough."', async () => {
    const k = build({ track: 'S', mode: 'hybrid', headphones: true, echo: true, brain: answers('can the amount be zero', 'The amount can be zero. No coins are needed for it, so return 0.') });
    await k.h.start();
    let t = await k.waitQuiet(1.5, 60);
    await k.say(t, 'can the amount be zero');
    t = await k.waitQuiet(1.5, k.sec() + 30);
    const end = await k.say(t, PART);
    let line: (typeof k.plays)[number] | undefined;
    for (let s = end; s < end + 12 && !line; s = Math.round((s + 0.1) * 10) / 10) {
      await goTo(k.h, s);
      line = k.plays.find((p) => p.from > end);
    }
    expect(line?.text).toMatch(/\?$/);
    await k.voiceOnly(line!.from + 0.3, 0.4, 'Cough.');
    await goTo(k.h, line!.from + 20);
    const turns = k.steps.map((s) => s.ev).filter((e): e is Extract<PolicyEvent, { kind: 'turn' }> => e.kind === 'turn');
    expect(turns.map((e) => e.turn.text).filter((x) => /cough/i.test(x))).toEqual([]);
    const plays = k.plays.filter((p) => p.text === line!.text);
    expect(plays).toHaveLength(2);
    expect(plays[1]!.to).not.toBeNull();
    const spoken = k.steps.map((s) => s.ev).filter((e): e is Spoken => e.kind === 'spoken' && e.line === line!.text);
    expect(spoken.map((e) => e.outcome)).toEqual(['played']);
    expect(k.h.systemLines()).not.toContain(BARGE_IN_NOTE);
  }, 60000);
});

describe('m1: a Replay is not stopped by a cough', () => {
  it('headphones on: a 0.4 s wordless voice 0.3 s into a Replay does not stop it and shows no note', async () => {
    const h = setupV3('R', { headphones: true });
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    h.policy.onTurn({ move: 'react', say: 'The amount can be zero, so return zero.' });
    await h.start();
    await goTo(h, 3);
    h.speech.voiceOn();
    h.speech.interim('can');
    await goTo(h, 5);
    h.speech.segment('can the amount be zero');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, 12);
    const line = h.view().lines.findLast((l) => l.who === 'interviewer');
    expect(line?.text).toBe('The amount can be zero, so return zero.');
    h.speaker.auto = false;
    h.actions.replay(line!.id);
    await goTo(h, 12.3);
    expect(h.speaker.playing).toBe(true);
    h.speech.voiceOn();
    await goTo(h, 12.7);
    h.speech.voiceOff();
    await h.settle();
    expect(h.speaker.playing).toBe(true);
    expect(h.systemLines()).not.toContain(BARGE_IN_NOTE);
  });

  it('guard: words still stop a Replay', async () => {
    const h = setupV3('R', { headphones: true });
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    h.policy.onTurn({ move: 'react', say: 'The amount can be zero, so return zero.' });
    await h.start();
    await goTo(h, 3);
    h.speech.voiceOn();
    h.speech.interim('can');
    await goTo(h, 5);
    h.speech.segment('can the amount be zero');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, 12);
    const line = h.view().lines.findLast((l) => l.who === 'interviewer');
    h.speaker.auto = false;
    h.actions.replay(line!.id);
    await goTo(h, 12.3);
    h.speech.voiceOn();
    h.speech.interim('wait so what');
    await goTo(h, 13);
    expect(h.speaker.playing).toBe(false);
  });
});
