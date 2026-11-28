// Review P0-1: Ask / Ctrl+Enter after the interviewer could not answer (both calls failed) or
// stayed silent asks the model again about that same turn, as a turn closed by Ask. After a turn
// that got a reply it does nothing, and it never runs while the interviewer thinks or speaks.

import { describe, expect, it } from 'vitest';
import type { InterviewerAct, PolicyEvent, TaskIO } from '@/contracts';
import { ASK_NOTE, RETRY_NOTE } from './lead/actor';
import { createLeadPolicy } from './lead/policy';
import { NO_REPLY_NOTE } from './lead/reply';
import { answered } from './testkit/fakes';
import { candidateLines, goTo, interviewerAct, setupV3, speak } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;

/** A session on the real lead policy; every event it gets is recorded. */
function leadSession() {
  const events: PolicyEvent[] = [];
  const h = setupV3({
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

/** The opening, then one spoken turn closed by silence, handled by the model as scripted. */
async function oneTurn(h: ReturnType<typeof leadSession>) {
  await h.start();
  await speak(h, { startedAt: 3, endedAt: 5, text: QUESTION });
  await goTo(h, 15);
}

describe('Ask after the interviewer could not answer', () => {
  it('both calls fail: the note; Ask asks the model again about that same turn, and its reply is spoken', async () => {
    const h = leadSession();
    const m = model(h);
    await oneTurn(h);
    expect(m.inputs).toHaveLength(2);
    expect(h.view().lines.at(-1)?.text).toBe(NO_REPLY_NOTE);
    expect(h.view().askable).toBe(true);
    const spoken = h.speaker.texts().length;

    m.answers.push({ reply: REPLY });
    h.actions.ask();
    await goTo(h, 20);
    expect(m.inputs).toHaveLength(3);
    const [first, , again] = m.inputs;
    expect(again?.turn).toBe(QUESTION);
    expect(again?.note).toBe(ASK_NOTE);
    // The model's transcript does not hold the turn twice: it is the same as the first time.
    expect(again?.transcript).toEqual(first?.transcript);
    const [turn, asked] = h.turns();
    expect(asked?.turn).toEqual({ ...turn?.turn, closedBy: 'ask' });
    expect(h.turns()).toHaveLength(2);
    expect(h.speaker.texts().slice(spoken)).toEqual([REPLY]);
    expect(h.transcript().slice(1)).toEqual([`you: ${QUESTION}`, `system: ${NO_REPLY_NOTE}`, `interviewer: ${REPLY}`]);
    expect(h.ai.callsOf('refineTurn')).toHaveLength(1);

    // The turn has its reply now: Ask does nothing more.
    expect(h.view().askable).toBe(false);
    h.actions.ask();
    await goTo(h, 25);
    expect(m.inputs).toHaveLength(3);
    expect(h.turns()).toHaveLength(2);
  });

  it('when the call asked again fails too (or gives no words), the same plain note shows again', async () => {
    const h = leadSession();
    const m = model(h);
    await oneTurn(h);
    h.actions.ask();
    await goTo(h, 20);
    expect(m.inputs).toHaveLength(4);
    expect(m.inputs[3]).toEqual(m.inputs[2]);
    expect(h.systemLines()).toEqual([NO_REPLY_NOTE, NO_REPLY_NOTE]);
    expect(candidateLines(h)).toHaveLength(1);

    // Ask means a reply is wanted: no words is retried once, then the note.
    m.answers.push({ reply: '', addressed: false }, { reply: '', addressed: false });
    h.actions.ask();
    await goTo(h, 25);
    expect(m.inputs).toHaveLength(6);
    expect(m.inputs[5]?.note).toBe(`${ASK_NOTE} ${RETRY_NOTE}`);
    expect(h.systemLines()).toEqual([NO_REPLY_NOTE, NO_REPLY_NOTE, NO_REPLY_NOTE]);
    expect(h.view().askable).toBe(true);
  });
});

describe('Ask after the self-assessment got no reply', () => {
  it('the turn asked again stays the self-assessment, and the report holds its words once', async () => {
    const h = leadSession();
    const m = model(h);
    await h.start();
    h.actions.end();
    await goTo(h, 3);
    expect(h.view().wrapUp).toBe(true);
    await speak(h, { startedAt: 4, endedAt: 6, text: 'I think it went well' });
    await goTo(h, 15);
    expect(h.view().lines.at(-1)?.text).toBe(NO_REPLY_NOTE);
    expect(candidateLines(h)[0]?.tag).toBe('self-assessment');

    m.answers.push({ reply: 'Thanks. Do you have any questions for me?' });
    h.actions.ask();
    await goTo(h, 20);
    expect(h.interviewerLines().at(-1)).toBe('Thanks. Do you have any questions for me?');
    expect(candidateLines(h)[0]?.tag).toBe('self-assessment');
    h.actions.end();
    await goTo(h, 25);
    expect(h.view().report.payload?.selfAssessment).toBe('I think it went well');
  });
});

describe('Ask after the interviewer stayed silent', () => {
  it('the model judged the turn thinking aloud: Ask asks it again, told the candidate wants a reply', async () => {
    const h = leadSession();
    const m = model(h);
    m.answers.push({ reply: '', addressed: false });
    await oneTurn(h);
    expect(m.inputs).toHaveLength(1);
    expect(m.inputs[0]?.note).toBeNull();
    expect(candidateLines(h)[0]?.tag).toBe('thinking aloud');
    expect(h.systemLines()).toEqual([]);
    expect(h.view().askable).toBe(true);
    const spoken = h.speaker.texts().length;

    m.answers.push({ reply: REPLY });
    h.actions.ask();
    await goTo(h, 20);
    expect(m.inputs).toHaveLength(2);
    expect(m.inputs[1]?.turn).toBe(QUESTION);
    expect(m.inputs[1]?.note).toBe(ASK_NOTE);
    expect(h.turns().map((e) => e.turn.closedBy)).toEqual(['silence', 'ask']);
    expect(h.speaker.texts().slice(spoken)).toEqual([REPLY]);
    expect(candidateLines(h)).toHaveLength(1);
    expect(candidateLines(h)[0]?.tag).toBe('to the interviewer');
  });
});

describe('Ask when there is nothing to ask again', () => {
  it('after a turn that got a reply, Ask does nothing', async () => {
    const h = leadSession();
    const m = model(h);
    m.answers.push({ reply: REPLY });
    await oneTurn(h);
    expect(h.interviewerLines().at(-1)).toBe(REPLY);
    expect(h.view().askable).toBe(false);
    h.actions.ask();
    await goTo(h, 25);
    expect(m.inputs).toHaveLength(1);
    expect(h.turns()).toHaveLength(1);
    expect(h.interviewerLines().at(-1)).toBe(REPLY);
  });

  it('before the candidate has said anything, Ask does nothing', async () => {
    const h = leadSession();
    model(h);
    await h.start();
    expect(h.view().askable).toBe(false);
    h.actions.ask();
    await goTo(h, 5);
    expect(h.ai.callsOf('interviewerAct')).toHaveLength(0);
  });

  it('never while the interviewer is thinking: a second Ask during the call asked again adds no call', async () => {
    const h = leadSession();
    const m = model(h);
    m.answers.push({ reply: '', addressed: false });
    await oneTurn(h);
    let open = () => {};
    m.hold(new Promise<void>((resolve) => { open = resolve; }));
    m.answers.push({ reply: REPLY });
    h.actions.ask();
    await goTo(h, 16);
    expect(m.inputs).toHaveLength(2);
    expect(h.view().interviewer?.thinking).toBe(true);
    expect(h.view().askable).toBe(false);
    h.actions.ask();
    await goTo(h, 17);
    m.release();
    open();
    await goTo(h, 22);
    expect(m.inputs).toHaveLength(2);
    expect(h.interviewerLines().at(-1)).toBe(REPLY);
  });

  it('never while the interviewer is speaking: Ask during a replayed line does nothing, after it ends it asks', async () => {
    const h = leadSession();
    const m = model(h);
    m.answers.push({ reply: '', addressed: false });
    await oneTurn(h);
    const opening = h.view().lines.find((l) => l.who === 'interviewer');
    h.speaker.auto = false;
    h.actions.replay(opening?.id ?? '');
    await h.settle();
    expect(h.view().mic).toBe('speaking');
    expect(h.view().askable).toBe(false);
    h.actions.ask();
    await goTo(h, 17);
    expect(m.inputs).toHaveLength(1);

    h.speaker.finish();
    h.speaker.auto = true;
    await h.settle();
    expect(h.view().askable).toBe(true);
    m.answers.push({ reply: REPLY });
    h.actions.ask();
    await goTo(h, 22);
    expect(m.inputs).toHaveLength(2);
    expect(h.interviewerLines().at(-1)).toBe(REPLY);
  });
});

describe('the Ask button state', () => {
  it('is on while a turn is open and while the newest turn is still being heard', async () => {
    const h = leadSession();
    const m = model(h);
    m.answers.push({ reply: REPLY });
    await h.start();
    expect(h.view().askable).toBe(false);
    h.speech.voiceOn();
    h.engine.said.push({ at: h.clock.now() + 100, word: 'hello' });
    await goTo(h, 1);
    expect(h.view().turnOpen).toBe(true);
    expect(h.view().askable).toBe(true);
    h.speech.voiceOff();
    h.actions.ask();
    await h.settle();
    expect(h.view().turnOpen).toBe(false);
    await goTo(h, 8);
    expect(h.turns()[0]?.turn.closedBy).toBe('ask');
    expect(h.view().askable).toBe(false);
  });
});
