// Second outside review of Ask after no reply, and of a joined turn's transcript:
// #1 a wordless turn (a cough) open after the failed turn: Ask closes it, and the failed turn is
//    asked about again; a wordless turn alone does not light Ask.
// #3 only an interviewer line in the model's own words is a reply: a scripted time warning after
//    the failed turn leaves Ask on (but the scripted wrap-up question is answered by a new turn).
// #4 a joined turn's earlier part, rewritten by refineTurn, is not sent to the model twice.
// Third review: a failed hearing on an Ask-closed turn does not answer the old turn in its place;
// a late result held during a cough goes out when the cough is let go.

import { describe, expect, it } from 'vitest';
import type { InterviewerAct, PolicyEvent, TaskIO } from '@/contracts';
import { ASK_NOTE } from './lead/actor';
import { WRAP_UP_LINE, createLeadPolicy } from './lead/policy';
import { NO_REPLY_NOTE } from './lead/reply';
import { answered, defer } from './testkit/fakes';
import type { HarnessOptions } from './testkit/harness';
import { candidateLines, goTo, interviewerAct, setupV3, speak, talk } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;

/** A session on the real lead policy; every event it gets is recorded. */
function leadSession(options: HarnessOptions = {}) {
  const events: PolicyEvent[] = [];
  const h = setupV3({
    ...options,
    createPolicy: (init) => {
      const policy = createLeadPolicy(init);
      return { dispatch: (event) => { events.push(event); return policy.dispatch(event); }, view: () => policy.view() };
    },
  });
  return Object.assign(h, { events, turns: () => events.filter((e): e is TurnEvent => e.kind === 'turn') });
}

/** The interviewer model answers from `answers`, oldest first; an Error (or nothing left) is a failed call. */
function model(h: ReturnType<typeof leadSession>) {
  const answers: (Partial<InterviewerAct> | Error)[] = [];
  const inputs: TaskIO['interviewerAct']['in'][] = [];
  let gate: Promise<void> | null = null;
  h.ai.on('interviewerAct', async (input) => {
    inputs.push(input);
    if (gate) await gate;
    const next = answers.shift();
    if (!next || next instanceof Error) throw next ?? new Error('the model did not answer');
    return answered(interviewerAct(next), { source: 'cloud', latencyMs: 300 });
  });
  return { answers, inputs, hold(until: Promise<void>) { gate = until; }, release() { gate = null; } };
}

const QUESTION = 'can the amount be zero';
const REPLY = 'Yes, it can be zero.';

/** Voice with no words for 300 ms: a cough. */
async function cough(h: ReturnType<typeof leadSession>): Promise<void> {
  h.speech.voiceOn();
  await h.clock.advance(300);
  h.speech.voiceOff();
  await h.settle();
}

describe('#1 Ask after no reply while a wordless turn is open', () => {
  it('a cough opens a turn; Ask within 1 s closes it, and the turn that got no reply is asked again', async () => {
    const h = leadSession();
    const m = model(h);
    await h.start();
    await speak(h, { startedAt: 3, endedAt: 5, text: QUESTION });
    await goTo(h, 15);
    expect(m.inputs).toHaveLength(2);
    expect(h.systemLines()).toEqual([NO_REPLY_NOTE]);
    const spoken = h.speaker.texts().length;

    await cough(h);
    expect(h.view().turnOpen).toBe(true);
    // Ask still has the turn that got no reply to ask about.
    expect(h.view().askable).toBe(true);
    m.answers.push({ reply: REPLY });
    h.actions.ask();
    await goTo(h, 25);
    expect(m.inputs).toHaveLength(3);
    expect(m.inputs[2]?.turn).toBe(QUESTION);
    expect(m.inputs[2]?.note).toBe(ASK_NOTE);
    expect(h.turns().map((e) => e.turn.closedBy)).toEqual(['silence', 'ask']);
    expect(h.speaker.texts().slice(spoken)).toEqual([REPLY]);
    expect(candidateLines(h)).toHaveLength(1);
    expect(h.view().askable).toBe(false);
  });

  it('a wordless turn alone does not light Ask, and Ask on it asks nothing', async () => {
    const h = leadSession();
    const m = model(h);
    m.answers.push({ reply: REPLY });
    await h.start();
    await speak(h, { startedAt: 3, endedAt: 5, text: QUESTION });
    await goTo(h, 15);
    expect(h.interviewerLines().at(-1)).toBe(REPLY);

    await cough(h);
    expect(h.view().turnOpen).toBe(true);
    expect(h.view().askable).toBe(false);
    h.actions.ask();
    await goTo(h, 25);
    expect(m.inputs).toHaveLength(1);
    expect(h.turns()).toHaveLength(1);
  });
});

describe('#3 a scripted line is not the reply to the turn', () => {
  // A 45-minute interview with no silence check-in in the way: the 15-minutes-left warning at 1800 s.
  const timed: HarnessOptions = {
    style: { format: 'google', strictness: 'strict', allowRun: true },
    routing: { interviewer: { stuckAfterSec: 100_000, warnAtSecLeft: [900, 600], maxHintLevel: 5 } },
  };

  it('the time warning plays after the failed turn: Ask stays on and asks the model again', async () => {
    const h = leadSession(timed);
    const m = model(h);
    await h.start();
    await speak(h, { startedAt: 1790, endedAt: 1792, text: QUESTION });
    await goTo(h, 1799);
    expect(h.systemLines()).toEqual([NO_REPLY_NOTE]);
    await goTo(h, 1803);
    expect(h.interviewerLines().at(-1)).toMatch(/15 minutes left/);
    expect(h.view().askable).toBe(true);

    m.answers.push({ reply: REPLY });
    h.actions.ask();
    await goTo(h, 1810);
    expect(m.inputs).toHaveLength(3);
    expect(m.inputs[2]?.note).toBe(ASK_NOTE);
    expect(h.interviewerLines().at(-1)).toBe(REPLY);
  });

  it('the scripted wrap-up question waits for a new turn: the failed turn before it is not asked again', async () => {
    const h = leadSession();
    const m = model(h);
    await h.start();
    await speak(h, { startedAt: 3, endedAt: 5, text: QUESTION });
    await goTo(h, 15);
    h.actions.end();
    await goTo(h, 18);
    expect(h.interviewerLines().at(-1)).toBe(WRAP_UP_LINE);
    expect(h.view().askable).toBe(false);
    h.actions.ask();
    await goTo(h, 25);
    expect(m.inputs).toHaveLength(2);
  });
});

describe('#4 a joined turn whose earlier part refineTurn rewrote', () => {
  const HEARD_A = 'can the amount be zero';
  const REFINED_A = 'can the amounts be zero';
  const HEARD_B = 'and can coins repeat';

  /** Turn A, its call held; refineTurn rewrites A; turn B closes and stops A's call. */
  async function joined(h: ReturnType<typeof leadSession>, m: ReturnType<typeof model>) {
    h.ai.on('refineTurn', (input) => ({ text: input.text === HEARD_A ? REFINED_A : input.text }));
    let open = () => {};
    m.hold(new Promise<void>((resolve) => { open = resolve; }));
    // The stopped call's answer, never used.
    m.answers.push({ reply: 'Yes.' });
    await h.start();
    await speak(h, { startedAt: 3, endedAt: 5, text: HEARD_A });
    await goTo(h, 8);
    expect(m.inputs).toHaveLength(1);
    expect(candidateLines(h)[0]).toMatchObject({ text: REFINED_A, heardLocal: HEARD_A });
    await speak(h, { startedAt: 9, endedAt: 10, text: HEARD_B });
    await goTo(h, 13);
    m.release();
    open();
  }

  const youLines = (input: TaskIO['interviewerAct']['in'] | undefined) => (input?.transcript ?? []).filter((t) => t.who === 'you');

  it('the model reads A once: in the joined turn, not again in the transcript', async () => {
    const h = leadSession();
    const m = model(h);
    await joined(h, m);
    m.answers.push({ reply: REPLY });
    await goTo(h, 25);
    expect(m.inputs).toHaveLength(2);
    expect(m.inputs[1]?.turn).toBe(`${HEARD_A} ${HEARD_B}`);
    expect(youLines(m.inputs[1])).toEqual([]);
    expect(h.interviewerLines().at(-1)).toBe(REPLY);
  });

  it('the same when the joined turn is asked about again with Ask', async () => {
    const h = leadSession();
    const m = model(h);
    await joined(h, m);
    await goTo(h, 25);
    // B's call and its retry failed.
    expect(m.inputs).toHaveLength(3);
    expect(h.systemLines()).toEqual([NO_REPLY_NOTE]);
    m.answers.push({ reply: REPLY });
    h.actions.ask();
    await goTo(h, 32);
    expect(m.inputs).toHaveLength(4);
    expect(m.inputs[3]?.turn).toBe(`${HEARD_A} ${HEARD_B}`);
    expect(m.inputs[3]?.note).toBe(ASK_NOTE);
    expect(youLines(m.inputs[3])).toEqual([]);
    expect(m.inputs[3]?.transcript).toEqual(m.inputs[1]?.transcript);
    expect(h.interviewerLines().at(-1)).toBe(REPLY);
  });
});

describe('third review: Ask after a failed hearing, a result held during a cough', () => {
  it('Ask closes a turn whose hearing failed: the old turn is not answered in its place', async () => {
    const h = leadSession();
    const m = model(h);
    await h.start();
    await speak(h, { startedAt: 3, endedAt: 5, text: QUESTION });
    await goTo(h, 15);
    expect(m.inputs).toHaveLength(2);
    const spoken = h.speaker.texts().length;
    // The candidate says something new, and every hearing of it fails: no caption, no final text.
    h.engine.misses = Array.from({ length: 40 }, () => 'error' as const);
    m.answers.push({ reply: REPLY });
    await talk(h, h.engine, 'actually never mind that');
    h.actions.ask();
    await goTo(h, 30);
    expect(m.inputs).toHaveLength(2);
    expect(h.speaker.texts().slice(spoken)).toEqual([]);
  });

  it('a hidden-test result that arrives during a cough goes to the policy when the cough is let go', async () => {
    const h = setupV3();
    h.runner.judgeGate = defer<void>();
    h.policy.on('doneButton', { move: 'silent', effects: ['judge'] });
    await h.start();
    await goTo(h, 10);
    h.actions.setCode('def f(x):\n    return x\n');
    await goTo(h, 11);
    h.actions.done();
    await goTo(h, 12);
    h.speech.voiceOn();
    await h.clock.advance(300);
    h.speech.voiceOff();
    await h.settle();
    expect(h.view().turnOpen).toBe(true);
    h.runner.judgeGate.resolve();
    await h.settle();
    // Held while the cough's turn is open (it might still turn out to be words).
    expect(h.policy.count('judged')).toBe(0);
    await goTo(h, 16);
    expect(h.view().turnOpen).toBe(false);
    expect(h.policy.count('judged')).toBe(1);
  });
});
