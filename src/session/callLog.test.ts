// The call log ("Calls this session") tells the same story as the Hybrid meter's totals: every
// model call the meter counts is a row, with the source its result reported, and nothing else. A
// call that got no answer is neither counted nor listed (it may never have reached an engine:
// rejected offline, or device work that never ran).

import { describe, expect, it } from 'vitest';
import type { InterviewerAct, MeterSnapshot, Policy, PrivacyEntry, TaskName } from '@/contracts';
import { answered, defer } from './testkit/fakes';
import { setup } from './testkit/harness';
import { fakeEngine, goTo, speak } from './testkit/v3';
import { createLeadPolicy } from './lead/policy';
import { ENGLISH_PENDING } from './zhFlow';

function act(patch: Partial<InterviewerAct> = {}): InterviewerAct {
  return {
    reply: '', addressed: true, action: 'none', hintLevel: null, followUpId: null, covered: [], approachId: null,
    approachQuality: 'unclear', time: null, space: null, ...patch,
  };
}

function lead() {
  let policy: Policy | null = null;
  const base = setup({ createPolicy: (init) => (policy = createLeadPolicy(init)) });
  const h = Object.assign(base, { engine: fakeEngine(base) });
  return { h, view: () => policy?.view() };
}

const LABELS: [TaskName, string][] = [
  ['hearTurn', 'Hearing'],
  ['interviewerAct', 'Interviewer turn'],
  ['refineTurn', 'Clean up your words'],
  ['polishEnglish', 'English tip'],
  ['howToSay', 'Chinese help'],
];

/** Per task: the meter's counts, and the call log's rows for it, by where they ran. */
function tally(meter: MeterSnapshot, log: PrivacyEntry[], task: TaskName, label: string) {
  const rows = log.filter((e) => e.what === label);
  return {
    meter: { onDevice: meter.byTask[task]?.onDevice ?? 0, cloud: meter.byTask[task]?.cloud ?? 0 },
    log: { onDevice: rows.filter((e) => e.where === 'device').length, cloud: rows.filter((e) => e.where === 'cloud').length },
  };
}

describe('the call log matches the meter', () => {
  it('lists every counted call of a turn: each caption, the clean-up, the English tip and the interviewer call', async () => {
    const { h } = lead();
    h.ai.on('interviewerAct', () => answered(act({ reply: 'Okay, go on.', addressed: false }), { source: 'cloud', latencyMs: 900 }));
    await h.start();
    await speak(h, { startedAt: 3, endedAt: 9, text: 'so I keep a window of the characters I have seen so far' });
    await goTo(h, 20);

    const meter = h.meter.snapshot();
    const log = h.view().privacyLog;
    // The turn took its text from captions: several hearing calls, all counted.
    expect(meter.byTask.hearTurn?.onDevice ?? 0).toBeGreaterThan(1);
    expect(meter.byTask.refineTurn?.onDevice).toBe(1);
    expect(meter.byTask.polishEnglish?.onDevice).toBe(1);
    expect(meter.byTask.interviewerAct?.cloud).toBe(1);
    for (const [task, label] of LABELS) {
      const { meter: counted, log: listed } = tally(meter, log, task, label);
      expect(listed, label).toEqual(counted);
    }
    expect(log.some((e) => e.what.endsWith('(no answer)'))).toBe(false);
  });

  it('a row says where the call really ran, as its result reported it', async () => {
    const { h } = lead();
    h.ai.on('interviewerAct', () => answered(act({ reply: 'Sure.', addressed: false }), { source: 'cloud' }));
    // Not where this task runs in the product: the row must follow the result, never a constant.
    h.ai.on('polishEnglish', () => answered({ said: null, better: null, why: null }, { source: 'cloud' }));
    h.ai.on('refineTurn', (input) => answered({ text: input.text }, { source: 'cloud' }));
    await h.start();
    await speak(h, { startedAt: 3, endedAt: 9, text: 'so I keep a window of the characters I have seen so far' });
    await goTo(h, 20);
    const log = h.view().privacyLog;
    expect(log.filter((e) => e.what === 'English tip')).toEqual([expect.objectContaining({ where: 'cloud' })]);
    expect(log.filter((e) => e.what === 'Clean up your words')).toEqual([expect.objectContaining({ where: 'cloud' })]);
  });

  it('an interviewer call that failed is neither listed nor counted', async () => {
    const { h } = lead();
    h.ai.on('interviewerAct', () => { throw new Error('the cloud is busy'); });
    await h.start();
    h.actions.say('Can you hear me?');
    await goTo(h, 20);
    const log = h.view().privacyLog;
    expect(h.ai.callsOf('interviewerAct')).toHaveLength(2);
    expect(log.filter((e) => e.what.startsWith('Interviewer turn'))).toEqual([]);
    expect(h.meter.snapshot().byTask.interviewerAct).toBeUndefined();
  });

  it('a failed English tip or clean-up is neither listed nor counted', async () => {
    const { h } = lead();
    h.ai.on('interviewerAct', () => answered(act({ reply: 'Sure.', addressed: false }), { source: 'cloud' }));
    h.ai.on('polishEnglish', () => { throw new Error('no on-device model'); });
    h.ai.on('refineTurn', () => { throw new Error('no on-device model'); });
    await h.start();
    await speak(h, { startedAt: 3, endedAt: 9, text: 'so I keep a window of the characters I have seen so far' });
    await goTo(h, 20);
    const log = h.view().privacyLog;
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(1);
    expect(h.ai.callsOf('refineTurn')).toHaveLength(1);
    expect(log.some((e) => e.what.startsWith('English tip') || e.what.startsWith('Clean up your words'))).toBe(false);
    expect(h.meter.snapshot().byTask.polishEnglish).toBeUndefined();
    expect(h.meter.snapshot().byTask.refineTurn).toBeUndefined();
  });

  it('hearing calls that missed are not listed: the rows are the meter\'s count', async () => {
    const { h } = lead();
    h.ai.on('interviewerAct', () => answered(act({ reply: 'Sure.', addressed: false }), { source: 'cloud' }));
    await h.start();
    h.engine.misses.push('unavailable', 'unavailable');
    await speak(h, { startedAt: 3, endedAt: 9, text: 'so I keep a window of the characters I have seen so far' });
    await goTo(h, 20);
    const log = h.view().privacyLog;
    const { meter: counted, log: listed } = tally(h.meter.snapshot(), log, 'hearTurn', 'Hearing');
    expect(h.engine.calls.length).toBeGreaterThan(counted.onDevice);
    expect(listed).toEqual(counted);
    expect(log.some((e) => e.what.endsWith('(no answer)'))).toBe(false);
  });
});

describe('Chinese help: the card and its call log row follow the real answer', () => {
  it('the pending card claims no source; the answer sets it, and the row is written after it with that source', async () => {
    const { h } = lead();
    const gate = defer<void>();
    h.ai.on('howToSay', async () => {
      await gate.promise;
      return answered({ say: 'Use a sliding window.', alts: [] }, { source: 'on_device' });
    });
    await h.start();
    h.actions.say('滑动窗口');
    await h.settle();
    expect(h.view().tips.at(-1)).toMatchObject({ kind: 'howto', better: ENGLISH_PENDING, source: null });
    expect(h.view().privacyLog.some((e) => e.what.startsWith('Chinese help'))).toBe(false);

    gate.resolve();
    await h.settle();
    expect(h.view().tips.at(-1)).toMatchObject({ better: 'Use a sliding window.', source: 'on_device' });
    expect(h.view().privacyLog.filter((e) => e.what.startsWith('Chinese help'))).toEqual([expect.objectContaining({ where: 'device', what: 'Chinese help' })]);
  });

  it('howToSay that fails is no row', async () => {
    const { h } = lead();
    h.ai.on('howToSay', () => { throw new Error('the cloud is busy'); });
    await h.start();
    h.actions.say('滑动窗口');
    await h.settle();
    expect(h.ai.callsOf('howToSay')).toHaveLength(1);
    expect(h.view().privacyLog.filter((e) => e.what.startsWith('Chinese help'))).toEqual([]);
  });
});
