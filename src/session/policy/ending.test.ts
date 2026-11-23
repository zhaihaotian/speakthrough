// SPEC 4.4 step 5, 4.8, 4.9: follow-ups, the wrap-up, End, and the requests that are not about the problem.

import { describe, expect, it } from 'vitest';
import type { Policy, PolicyEvent, UtteranceInfo } from '@/contracts';
import { createPolicy } from '../policy';
import { SCENARIO_INIT } from '../fixtures/scenarios';
import { OPTIMAL, begin, heard, initWith, judged, play, problemWith, reviewed, said, typed } from './testkit';

const tick = (at: number): PolicyEvent => ({ kind: 'tick', at });
const end = (at: number): PolicyEvent => ({ kind: 'endPressed', at });

/** Through to the first follow-up: asked at t = 105 (index 0), waiting for the answer. */
function atFollowUp(p: Policy = begin()): Policy {
  play(p, [
    said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20), said(90, 'tracing'),
    { kind: 'doneButton', at: 100 }, judged(101), reviewed(104),
    { kind: 'followUpAsked', at: 105, index: 0 },
  ]);
  return p;
}

/** Through to "How do you think it went?" by pressing End at t = 300. */
function atSelfAssess(p: Policy = begin()): Policy {
  play(p, [said(10, 'thinking'), end(300)]);
  return p;
}

describe('follow-ups', () => {
  it('thinking aloud is not the answer yet; the answer is acknowledged and covers the item', () => {
    const p = atFollowUp();
    expect(p.dispatch(said(120, 'thinking')).move).toBe('silent');
    expect(p.view().pending).toBe('followUp');
    const d = p.dispatch(said(150, 'approach', { approach: { id: null, quality: 'unclear' } }));
    expect(d).toMatchObject({ move: 'ackFollowUp', tag: 'follow-up' });
    expect(p.view().checklist.followUp).toMatchObject({ by: 'interviewer' });
  });

  it('what they say about the variant does not rewrite the complexity of their solution', () => {
    const p = atFollowUp();
    p.dispatch(said(150, 'answer', { time: 'O(n^2)', space: 'O(1)', edgeIds: ['empty'], also: ['tracing'] }));
    expect(p.view().complexity).toEqual({ time: 'O(n)', space: 'O(k)' });
    expect(p.view().edgeIdsCovered).toEqual([]);
  });

  it('no answer: the question is left, uncovered, and the interview moves on', () => {
    const p = atFollowUp();
    expect(p.dispatch(said(150, 'stuck'))).toMatchObject({ move: 'ack', say: "That's fine. Let's leave that one there.", hintLevel: null });
    expect(p.view().checklist.followUp).toBeUndefined();
    expect(p.dispatch(tick(154)).move).toBe('followUp');
  });

  it('a follow-up nobody takes up is left after twice the stuck time, so the interview goes on', () => {
    const p = atFollowUp();
    expect(p.dispatch(tick(284)).move).toBe('silent');
    expect(p.dispatch(tick(285))).toMatchObject({ move: 'ack', say: "That's fine. Let's leave that one there." });
    expect(p.dispatch(tick(289)).move).toBe('followUp');
  });

  it('asks at most two, never the same one, then moves to the self-assessment', () => {
    const p = atFollowUp();
    const second = play(p, [said(150, 'answer'), tick(153), tick(154)]);
    expect(second.map((d) => d.move)).toEqual(['ackFollowUp', 'silent', 'followUp']);
    expect(second[2]?.followUp?.candidates).toEqual([1, 2, 3, 4]);
    const last = play(p, [{ kind: 'followUpAsked', at: 156, index: 3 }, said(200, 'answer'), tick(204)]).at(-1);
    expect(last?.move).toBe('selfAssess');
    expect(p.view().followUpsAsked).toEqual([0, 3]);
  });

  it('with ten minutes or less left there is no second one', () => {
    const p = begin();
    play(p, [
      said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20), said(2050, 'tracing'),
      { kind: 'doneButton', at: 2060 }, judged(2061), reviewed(2064),
      { kind: 'followUpAsked', at: 2066, index: 1 }, said(2096, 'answer'),
    ]);
    // The warning itself is due first; the self-assessment follows on the next tick.
    expect(play(p, [tick(2100), tick(2101)]).map((d) => d.move)).toEqual(['timeWarning', 'selfAssess']);
  });

  it('nothing counts as the answer until the controller reports the question as spoken', () => {
    const p = begin();
    const offered = play(p, [
      said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20), said(90, 'tracing'),
      { kind: 'doneButton', at: 100 }, judged(101), reviewed(104),
    ]).at(-1);
    expect(offered?.move).toBe('followUp');
    expect(p.view()).toMatchObject({ phase: 'followUp', pending: null });
    // The rest of what they were saying while the interviewer was still talking.
    expect(p.dispatch(said(106, 'answer')).move).toBe('silent');
    expect(p.dispatch({ kind: 'followUpAsked', at: 110, index: 2 }).move).toBe('silent');
    expect(p.view()).toMatchObject({ pending: 'followUp', followUpsAsked: [2] });
    expect(p.dispatch(said(125, 'answer')).move).toBe('ackFollowUp');
    // A stray second report does not reopen it.
    expect(p.dispatch({ kind: 'followUpAsked', at: 126, index: 3 }).move).toBe('silent');
    expect(p.view()).toMatchObject({ pending: null, followUpsAsked: [2, 3] });
  });

  it('a report that never comes does not hang the interview either', () => {
    const p = begin();
    play(p, [
      said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20), said(90, 'tracing'),
      { kind: 'doneButton', at: 100 }, judged(101), reviewed(104),
    ]);
    expect(p.dispatch(tick(283)).move).toBe('silent');
    expect(p.dispatch(tick(284)).move).toBe('ack');
  });

  it('still talking after "that\'s enough" holds the next question back', () => {
    const p = atFollowUp();
    play(p, [said(150, 'answer'), said(153, 'thinking')]);
    expect(p.dispatch(tick(154)).move).toBe('silent');
    expect(p.dispatch(tick(157)).move).toBe('followUp');
  });

  it('"I\'m done" during a follow-up does not run the hidden tests on the variant', () => {
    const p = atFollowUp();
    // Saying it is their answer to the follow-up (so is the button: see replies.test.ts).
    expect(p.dispatch(said(160, 'done'))).toMatchObject({ move: 'ackFollowUp', effects: [], note: null });
    expect(p.dispatch({ kind: 'doneButton', at: 162 })).toMatchObject({ move: 'silent', effects: [], note: null });
  });

  it('a problem with nothing useful to ask goes straight to the self-assessment', () => {
    const none = problemWith((notes) => { notes.followUps = []; });
    const onlyOptimize = problemWith((notes) => {
      notes.followUps = [{ kind: 'optimize', ask: 'Can you make it faster?', goodAnswer: 'Use a window.' }];
    });
    for (const problem of [none, onlyOptimize]) {
      const p = begin(initWith({}, {}, problem));
      const last = play(p, [
        said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20), said(90, 'tracing'),
        { kind: 'doneButton', at: 100 }, judged(101), reviewed(104),
      ]).at(-1);
      expect(last?.move).toBe('selfAssess');
    }
  });
});

describe('the wrap-up', () => {
  it('End once asks for the self-assessment; End again goes to the report at once', () => {
    const p = begin();
    play(p, [said(10, 'thinking')]);
    expect(p.dispatch(end(300))).toMatchObject({ move: 'selfAssess', say: "Okay, let's stop here. How do you think it went?" });
    expect(p.view()).toMatchObject({ phase: 'wrapUp', pending: 'selfAssess', ended: false });
    expect(p.dispatch(end(305))).toMatchObject({ move: 'silent', say: null, effects: ['finish'] });
    expect(p.view()).toMatchObject({ phase: 'ended', ended: true, pending: null });
  });

  it('End while already wrapping up finishes too', () => {
    const p = begin();
    play(p, [said(10, 'thinking'), tick(2700)]);
    expect(p.view().phase).toBe('wrapUp');
    expect(p.dispatch(end(2705)).effects).toEqual(['finish']);
  });

  it('a question for the interviewer is answered; anything else is the goodbye', () => {
    const p = atSelfAssess();
    expect(p.dispatch(said(320, 'answer'))).toMatchObject({ move: 'wrapUp', tag: 'self-assessment' });
    const answered = p.dispatch(said(330, 'question'));
    expect(answered).toMatchObject({ move: 'answer', effects: ['answerQuestion'], checks: [] });
    expect(p.view().pending).toBe('questions');
    expect(p.dispatch({ kind: 'ask', at: 340, text: 'And how is the report scored?' }).effects).toEqual(['answerQuestion']);
    // A line that may be a question (on-device, unpunctuated questions often come out as unsure)
    // gets the chip rather than a goodbye; a plain "no" ends it.
    expect(p.dispatch(said(360, 'unsure'))).toMatchObject({ move: 'silent', effects: [], askChip: true });
    expect(p.dispatch(said(368, 'smallTalk'))).toMatchObject({
      move: 'ack', say: 'Thanks for your time. Your report is next.', effects: ['finish'], askChip: false,
    });
  });

  it('the rest of a long self-assessment is not taken for "no questions"', () => {
    const p = atSelfAssess();
    expect(p.dispatch(said(320, 'answer')).move).toBe('wrapUp');
    // Two more sentences of the same turn, then a real pause and the real reply.
    expect(play(p, [said(322, 'answer'), said(325, 'thinking')]).map((d) => d.move)).toEqual(['silent', 'silent']);
    expect(p.view()).toMatchObject({ pending: 'questions', ended: false });
    expect(p.dispatch(tick(344)).effects).toEqual([]);
    expect(p.dispatch(said(345, 'smallTalk')).effects).toEqual(['finish']);
  });

  it('a sentence that was already under way when the question came is not its answer', () => {
    const p = begin();
    play(p, [said(10, 'approach', { approach: OPTIMAL }), said(10.5, 'answer')]);
    // Said half a second after "What would be the time and space complexity?" was decided.
    expect(p.view().pending).toBe('complexity');
    expect(p.dispatch(said(18, 'answer', { time: 'O(n)', space: 'O(k)' })).move).toBe('goAhead');
    // Unless that sentence already gave what the question asks for.
    const early = begin();
    play(early, [said(10, 'approach', { approach: OPTIMAL })]);
    expect(early.dispatch(said(10.5, 'thinking', { time: 'O(n)', space: 'O(k)' })).move).toBe('goAhead');
    // An utterance delivered late keeps its own timestamp for this purpose.
    const q = atSelfAssess();
    play(q, [tick(310)]);
    expect(q.dispatch(heard(300.5, 311, 'answer')).move).toBe('silent');
    expect(q.view().pending).toBe('selfAssess');
  });

  it('twenty seconds without a reply to "any questions?" ends the session, after the answer has had time to play', () => {
    const p = atSelfAssess();
    p.dispatch(said(320, 'answer'));
    expect(p.dispatch(tick(339)).move).toBe('silent');
    const quiet = atSelfAssess();
    play(quiet, [said(320, 'answer'), said(330, 'question')]);
    expect(quiet.dispatch(tick(350)).effects).toEqual([]);
    expect(quiet.dispatch(tick(358)).effects).toEqual(['finish']);
    expect(p.dispatch(tick(340))).toMatchObject({ move: 'ack', effects: ['finish'] });
  });

  it('nobody answers "how do you think it went?": the last question is asked anyway, then the session ends', () => {
    const p = atSelfAssess();
    expect(p.dispatch(tick(344)).move).toBe('silent');
    expect(p.dispatch(tick(345)).move).toBe('wrapUp');
    expect(p.dispatch(tick(365)).effects).toEqual(['finish']);
  });

  it('after finish the policy is ended: every later event is silent and changes nothing', () => {
    const p = atSelfAssess();
    play(p, [said(320, 'answer'), said(330, 'answer')]);
    const before = p.view();
    const later = play(p, [
      said(400, 'question'), said(410, 'stuck'), { kind: 'doneButton', at: 420 }, judged(421), tick(5000), end(5001),
      { kind: 'ask', at: 5002, text: 'hello?' }, typed(5003), { kind: 'run', at: 5004, ok: true }, { kind: 'start', at: 5005 },
    ]);
    for (const d of later) expect(d).toMatchObject({ move: 'silent', say: null, effects: [], checks: [], note: null, tag: null });
    expect(p.view()).toEqual(before);
  });
});

describe('requests that are not about the problem', () => {
  it('Ctrl+Enter answers the line as a question, whatever it was taken as', () => {
    const p = begin();
    expect(p.dispatch(said(20, 'unsure'))).toMatchObject({ move: 'silent', askChip: true, tag: 'not sure it was a question' });
    const d = p.dispatch({ kind: 'ask', at: 22, text: 'what if it is empty' });
    expect(d).toMatchObject({ move: 'answer', say: null, effects: ['answerQuestion'], tag: 'question' });
    expect(d.checks[0]).toMatchObject({ item: 'clarify', state: { by: 'candidate', detail: 'you asked', at: 22 } });
    const again = p.dispatch(said(40, 'question'));
    expect(again.checks[0]?.state).toMatchObject({ detail: 'you asked 2 questions', at: 22 });
  });

  it('"could you repeat that?" replays at normal speed and leaves what was pending alone', () => {
    const p = begin();
    p.dispatch(said(20, 'approach', { approach: OPTIMAL }));
    const d = p.dispatch(said(30, 'repeat'));
    expect(d).toMatchObject({ move: 'repeat', say: null, replayRate: 1, rephrase: 'none', tag: 'repeat request' });
    expect(p.view().pending).toBe('complexity');
  });

  it('help with English never reaches the interviewer', () => {
    const p = begin();
    p.dispatch(said(20, 'approach', { approach: OPTIMAL }));
    expect(p.dispatch(said(30, 'howToSay', { time: 'O(n)' }))).toMatchObject({ move: 'silent', tag: 'English help', checks: [] });
    expect(p.view().pending).toBe('complexity');
  });
});

describe('robustness', () => {
  it('ignores everything before start, and a second start', () => {
    const p = createPolicy(SCENARIO_INIT);
    expect(play(p, [said(1, 'question'), typed(2), tick(500), end(600)]).every((d) => d.move === 'silent')).toBe(true);
    expect(p.view()).toMatchObject({ phase: 'opening', ended: false });
    expect(p.dispatch({ kind: 'start', at: 700 }).move).toBe('opening');
    expect(p.dispatch({ kind: 'start', at: 701 }).move).toBe('silent');
  });

  it('time never runs backwards, and a bad timestamp is the last good one', () => {
    const p = begin();
    play(p, [said(100, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(110)]);
    // An event stamped earlier than the last one must not look like 90 seconds of silence later on.
    p.dispatch(typed(50, 10, 300));
    expect(p.dispatch(tick(199)).move).toBe('silent');
    expect(p.dispatch(tick(Number.NaN)).move).toBe('silent');
    expect(p.dispatch(tick(200)).move).toBe('checkIn');
  });

  it('survives classifier output that does not have the promised shape', () => {
    const p = begin();
    const broken = { text: 42, category: 'banana', also: null, approach: { id: 7, quality: 'great' }, time: 12, space: '   ', edgeIds: 'empty' };
    expect(() => p.dispatch({ kind: 'utterance', at: 10, heardAt: 10, info: broken as unknown as UtteranceInfo })).not.toThrow();
    // A heardAt that is missing, or later than the event itself, is taken as the event time.
    for (const heardAt of [undefined as never, Number.NaN, 99]) {
      expect(p.dispatch({ kind: 'utterance', at: 11, heardAt, info: broken as unknown as UtteranceInfo })).toMatchObject({ move: 'silent', tag: 'thinking aloud' });
    }
    const unknownEdge = p.dispatch(said(20, 'edgeCase', { edgeIds: ['no-such-edge'] }));
    expect(unknownEdge.checks).toEqual([]);
    expect(() => play(p, [
      { kind: 'judged', at: 30, version: 1, result: null },
      { kind: 'judged', at: 30, version: Number.NaN, result: 'passed' as never },
      { kind: 'followUpAsked', at: 31, index: 99 },
      { kind: 'reviewed', at: 32, version: 1, review: { time: 5 } as never },
      { kind: 'reviewed', at: 32, version: undefined as never, review: null },
      { kind: 'bogus', at: 33 } as never,
    ])).not.toThrow();
  });

  it('view() hands out copies', () => {
    const p = begin();
    p.dispatch(said(20, 'question', { edgeIds: ['empty'] }));
    const view = p.view();
    view.checklist.hintsUsed = 99;
    view.edgeIdsCovered.push('x');
    if (view.checklist.clarify) view.checklist.clarify.detail = 'changed';
    expect(p.view().checklist.hintsUsed).toBe(0);
    expect(p.view().edgeIdsCovered).toEqual(['empty']);
    expect(p.view().checklist.clarify?.detail).toBe('you asked');
  });

  it('a decision is the caller\'s to keep: later events do not change it', () => {
    const p = begin();
    const first = p.dispatch(said(20, 'question', { edgeIds: ['empty'] }));
    const snapshot = structuredClone(first);
    play(p, [said(30, 'question', { edgeIds: ['single'] }), said(40, 'stuck')]);
    expect(first).toEqual(snapshot);
  });
});

describe('a reply soon after their own last sentence', () => {
  it('after End, the self-assessment counts even when it comes within a few seconds of their last words', () => {
    const p = begin();
    play(p, [said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), said(100, 'thinking')]);
    expect(p.dispatch(end(100.5)).move).toBe('selfAssess');
    // 3.5 s after the question, 3.6 s after their previous sentence.
    const reply = p.dispatch(heard(103.6, 104, 'answer'));
    expect(reply.move).toBe('wrapUp');
    expect(reply.tag).toBe('self-assessment');
  });

  it('a second sentence of the self-assessment still does not answer "any questions for me?"', () => {
    const p = atSelfAssess();
    expect(p.dispatch(heard(310, 310.5, 'answer')).move).toBe('wrapUp');
    expect(p.dispatch(heard(313.5, 314, 'thinking')).effects).not.toContain('finish');
  });
});
