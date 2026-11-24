// Wave 2 outsider review: the ways a live session differs from the scripted one. Utterances reach
// the policy seconds after they were said, the candidate repeats themselves, and the on-device
// classifier mislabels about a quarter of what it hears. Each test here was written against a
// failure found while trying to break the engine, or pins a rule the review checked.

import { describe, expect, it } from 'vitest';
import type { PolicyEvent, Problem } from '@/contracts';
import { SCENARIO_A, SCENARIO_B, SCENARIO_INIT } from '../fixtures/scenarios';
import type { ScenarioStep } from '../fixtures/scenarios';
import {
  BRUTE, OPTIMAL, PROBLEM, begin, failing, heard, initWith, judged, play, reviewed, said, strictPolicy, typed, unjudged,
} from './testkit';

const tick = (at: number): PolicyEvent => ({ kind: 'tick', at });
const done = (at: number): PolicyEvent => ({ kind: 'doneButton', at });
const run = (at: number): PolicyEvent => ({ kind: 'run', at, ok: true });
const AGREED = said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' });

describe('one "I\'m done" is one submission, whatever the result did to the phase', () => {
  it('the rest of the sentence, heard right after a too-slow push, does not run the tests again', () => {
    const p = begin();
    play(p, [said(60, 'approach', { approach: BRUTE, time: 'O(n^2)' }), said(70, 'startCoding'), typed(100), run(150)]);
    expect(p.dispatch(heard(200, 200.3, 'done')).effects).toEqual(['judge']);
    expect(p.dispatch(judged(201, { tooSlow: true })).move).toBe('pushOptimize');
    const tail = p.dispatch(heard(202, 205, 'done'));
    expect(tail).toMatchObject({ move: 'silent', effects: [], note: null, tag: 'done coding' });
    expect(p.view()).toMatchObject({ phase: 'discussing', pending: 'optimize' });
  });

  it('a second click right after the result came back is the same submission', () => {
    const p = begin();
    play(p, [AGREED, typed(100), run(150), done(200), failing(200.5)]);
    expect(p.view()).toMatchObject({ phase: 'coding', pending: 'failingInput' });
    expect(p.dispatch(done(201.5))).toMatchObject({ move: 'silent', effects: [] });
    // Once the question has been heard, the button means it again.
    expect(p.dispatch(done(230)).effects).toEqual(['judge']);
  });

  it('an edit in between makes it a new submission, however soon', () => {
    const p = begin();
    // Edits reported within three seconds of "I'm done" are the tail of the submitted code.
    play(p, [AGREED, typed(100), run(150), heard(200, 200.3, 'done'), failing(200.5), typed(202, 9, 300)]);
    expect(p.dispatch(heard(201.8, 202.5, 'done')).effects).toEqual([]);
    // One after that is new code.
    p.dispatch(typed(203.5, 9, 330));
    expect(p.dispatch(heard(203.8, 205, 'done')).effects).toEqual(['judge']);
  });

  it('after a judge that could not run, the next "done" tries again at once', () => {
    const p = begin();
    play(p, [AGREED, typed(100), run(150), heard(200, 200.3, 'done'), unjudged(200.5)]);
    expect(p.dispatch(heard(201.8, 206, 'done')).effects).toEqual(['judge']);
  });

  it('"Yes, I\'m done" that declines the walkthrough is labelled as what it was, not as thinking aloud', () => {
    const p = begin();
    play(p, [AGREED, typed(100), done(200), failing(201)]);
    expect(p.view().pending).toBe('walkthrough');
    expect(p.dispatch(said(215, 'done'))).toMatchObject({ move: 'askFailingInput', tag: 'done coding' });
  });

  it('a "done" said in the same breath never declines the walkthrough, even when it arrives late', () => {
    const p = begin();
    play(p, [AGREED, typed(100), heard(200, 200.3, 'done'), failing(201)]);
    expect(p.dispatch(heard(203.5, 209, 'done'))).toMatchObject({ move: 'silent', effects: [] });
    expect(p.view().pending).toBe('walkthrough');
  });
});

describe('"I\'m done" before any code is written', () => {
  it('the button gets a word, not a hidden-test run of the empty starter and a walkthrough request', () => {
    const p = begin();
    play(p, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' })]);
    const d = p.dispatch(done(90));
    expect(d).toMatchObject({ move: 'ack', say: "I don't see any code yet. Take your time.", effects: [], note: null });
    expect(p.view()).toMatchObject({ phase: 'discussing', pending: null });
    expect(p.view().checklist.hiddenTests).toBeUndefined();
    // Once there is code, the button submits it.
    p.dispatch(typed(150));
    expect(p.dispatch(done(200)).effects).toEqual(['judge']);
  });

  it('a spoken "done" with no code is only talk, as before', () => {
    const p = begin();
    expect(p.dispatch(said(60, 'done'))).toMatchObject({ move: 'silent', effects: [], tag: 'thinking aloud' });
  });
});

describe('the wrap-up with a classifier that misses unpunctuated questions', () => {
  function atQuestions() {
    const p = begin();
    play(p, [said(10, 'thinking'), { kind: 'endPressed', at: 300 }, said(320, 'answer')]);
    expect(p.view().pending).toBe('questions');
    return p;
  }

  it('"what does a normal day on the team look like" taken as unsure gets the chip; it does not end the interview', () => {
    const p = atQuestions();
    expect(p.dispatch(said(340, 'unsure'))).toMatchObject({ move: 'silent', askChip: true, effects: [] });
    expect(p.view()).toMatchObject({ ended: false, pending: 'questions' });
    // The chip (or Ctrl+Enter) asks it; the interviewer answers.
    expect(p.dispatch({ kind: 'ask', at: 345, text: 'what does a normal day on the team look like' }).move).toBe('answer');
  });

  it('nothing more after the chip: the interview still ends by itself', () => {
    const p = atQuestions();
    play(p, [said(340, 'unsure')]);
    expect(p.dispatch(tick(359)).effects).toEqual([]);
    expect(p.dispatch(tick(360))).toMatchObject({ move: 'ack', effects: ['finish'] });
  });

  it('a self-assessment taken as unsure still moves the wrap-up on', () => {
    const p = begin();
    play(p, [said(10, 'thinking'), { kind: 'endPressed', at: 300 }]);
    expect(p.dispatch(said(320, 'unsure'))).toMatchObject({ move: 'wrapUp', tag: 'self-assessment' });
  });
});

describe('"Clarified the problem" is for questions about the problem', () => {
  it('"should I use a sliding window?" is answered, but is not a clarifying question', () => {
    const p = begin();
    const d = p.dispatch(said(60, 'question', { also: ['approach'], approach: OPTIMAL }));
    expect(d).toMatchObject({ move: 'answer', effects: ['answerQuestion'], checks: [] });
    expect(p.view().checklist.clarify).toBeUndefined();
    // A question about the problem itself still is.
    expect(p.dispatch(said(70, 'question', { edgeIds: ['empty'] })).checks.map((c) => c.item)).toContain('clarify');
  });
});

describe('the walkthrough sessions still hold when every line arrives late', () => {
  // The controller dispatches an utterance after the classifier (about a second on-device) and
  // after the interviewer's own line; ticks, results and edits come through the same queue.
  const delayed = (step: ScenarioStep, lag: number): PolicyEvent => {
    const e = step.event;
    if (e.kind === 'start') return e;
    if (e.kind === 'utterance') return { ...e, at: e.at + lag, heardAt: e.at };
    return { ...e, at: e.at + lag };
  };

  for (const [name, steps] of [['A', SCENARIO_A], ['B', SCENARIO_B]] as const) {
    it.each([0.5, 1.5, 3, 6])(`session ${name}, every event %s s late: the same moves, lines and checks`, (lag) => {
      const p = strictPolicy(SCENARIO_INIT);
      for (const step of steps) {
        const d = p.dispatch(delayed(step, lag));
        expect({ move: d.move, say: d.say, effects: d.effects }, `${step.label} (${lag} s late)`).toEqual({
          move: step.expect.move, say: step.expect.say, effects: step.expect.effects,
        });
        expect(d.checks.map((c) => c.item).sort(), step.label).toEqual([...step.expect.checks].sort());
      }
    });
  }
});

describe('"Sure." is a yes to the request, not the walkthrough itself', () => {
  function asked() {
    const p = begin();
    play(p, [AGREED, typed(100), done(200), failing(201)]);
    expect(p.view().pending).toBe('walkthrough');
    return p;
  }

  it.each(['Sure.', 'Okay, let me.', 'Yeah, sure.', "Yes. Let's see."])('"%s" leaves room for the walkthrough that follows', (text) => {
    const p = asked();
    expect(p.dispatch(said(212, 'answer', { text }))).toMatchObject({ move: 'silent', effects: [] });
    expect(p.view().pending).toBe('walkthrough');
    // Then the walkthrough itself, which earns the credit and moves the pipeline on.
    const d = p.dispatch(said(230, 'tracing', { text: 'For abcbde, left starts at zero...' }));
    expect(d.move).toBe('askFailingInput');
    expect(p.view().checklist.verify?.detail).toBe('traced an example when asked');
  });

  it('an answer with content is the reply: "No, I think it\'s fine" declines it at once', () => {
    const p = asked();
    expect(p.dispatch(said(212, 'answer', { text: "No, I think it's fine." })).move).toBe('askFailingInput');
    expect(p.view().checklist.verify).toBeUndefined();
  });

  it('a yes with no walkthrough after it still does not hang the interview', () => {
    const p = asked();
    play(p, [said(212, 'answer', { text: 'Sure.' })]);
    expect(p.dispatch(tick(231)).move).toBe('silent');
    expect(p.dispatch(tick(232)).move).toBe('askFailingInput');
  });

  it('the same for "any other cases you\'d test?": "Yes." comes before the cases', () => {
    const p = begin(initWith({ strictness: 'collaborative' }));
    play(p, [AGREED, typed(100), run(150), done(200), judged(201)]);
    expect(p.dispatch(reviewed(204)).move).toBe('askOtherCases');
    expect(p.dispatch(said(212, 'answer', { text: 'Yes.' })).move).toBe('silent');
    expect(p.view().pending).toBe('otherCases');
    p.dispatch(said(220, 'edgeCase', { edgeIds: ['all-same'] }));
    expect(p.view().checklist.edgeCases?.detail).toContain('every character the same · when asked');
  });
});

describe('a check-in is answered by what comes after it', () => {
  it('a sentence said before "where are you stuck?" does not use the question up: the reply after it earns the hint', () => {
    const p = begin();
    play(p, [said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20)]);
    expect(p.dispatch(tick(110)).move).toBe('checkIn');
    // Heard just before the check-in was decided, dispatched after it.
    expect(p.dispatch(heard(109, 112, 'thinking')).move).toBe('silent');
    expect(p.view().pending).toBe('checkIn');
    // The real reply.
    expect(p.dispatch(said(120, 'answer'))).toMatchObject({ move: 'hint', hintLevel: 1, tag: 'stuck' });
  });

  it('if no reply follows, the hint still comes, once, and nothing hangs', () => {
    const p = begin();
    play(p, [said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20), tick(110), heard(109, 112, 'thinking')]);
    const later = play(p, [tick(150), tick(201), tick(202), tick(400)]);
    expect(later.map((d) => d.move)).toEqual(['silent', 'silent', 'hint', 'silent']);
  });
});

describe('a review that arrives after the pipeline went on without it', () => {
  it('says nothing, but the report still learns which approach the code really uses', () => {
    const p = begin();
    play(p, [
      said(60, 'approach', { approach: BRUTE, time: 'O(n^2)', space: 'O(k)' }), said(70, 'startCoding'), typed(100), run(150),
      done(200), judged(201),
    ]);
    // Eight seconds without a review: on to the follow-up.
    expect(p.dispatch(tick(209)).move).toBe('followUp');
    expect(p.dispatch(reviewed(215))).toMatchObject({ move: 'silent', effects: [] });
    expect(p.view()).toMatchObject({ phase: 'followUp', approach: OPTIMAL });
    expect(p.view().checklist.approach?.detail).toBe('brute force → sliding window with last-seen indexes');
  });
});

describe('input the contract promises but a live session may not deliver', () => {
  // A throw from dispatch would stop the controller's queue: the interview would freeze.
  it('an utterance whose info is missing or mangled is heard as thinking aloud, not a crash', () => {
    const p = begin();
    const mangled: unknown[] = [
      undefined, null, 42, 'text', {}, { category: 'question' },
      { text: null, category: 'approach', approach: 'x', also: 'done', edgeIds: [1, null, 'empty'] },
    ];
    for (const info of mangled) {
      const d = p.dispatch({ kind: 'utterance', at: 10, heardAt: 10, info } as unknown as PolicyEvent);
      expect(d.move === 'silent' || d.move === 'answer' || d.move === 'askWalkthrough', JSON.stringify(info)).toBe(true);
    }
    expect(p.dispatch(said(20, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' })).move).toBe('goAhead');
  });

  it('a problem whose notes lack a list still runs a whole interview', () => {
    const bare = {
      ...PROBLEM, hidden: { ...PROBLEM.hidden, approaches: undefined, edgeCases: undefined, followUps: undefined, hints: undefined },
    } as unknown as Problem;
    const p = begin(initWith({}, {}, bare));
    const all = play(p, [
      said(10, 'question', { edgeIds: ['empty'] }), said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }),
      said(70, 'stuck'), typed(100), said(150, 'tracing', { edgeIds: ['empty'] }), { kind: 'doneButton', at: 200 }, failing(201),
      { kind: 'doneButton', at: 300 }, judged(301, {}, 2), reviewed(304, undefined, 2), tick(320), said(340, 'answer'), said(360, 'smallTalk'),
    ]);
    expect(all.map((d) => d.move)).toEqual([
      'answer', 'goAhead', 'hint', 'silent', 'silent', 'silent', 'askFailingInput', 'silent', 'silent', 'selfAssess', 'silent',
      'wrapUp', 'ack',
    ]);
    expect(p.view().ended).toBe(true);
  });

  it('a problem with no notes at all does not crash either', () => {
    const p = begin(initWith({}, {}, { ...PROBLEM, hidden: undefined } as unknown as Problem));
    const all = play(p, [said(60, 'approach', { approach: OPTIMAL }), said(70, 'stuck'), typed(100), { kind: 'doneButton', at: 200 }, judged(201)]);
    // "I'm stuck" while the complexity is asked answers that question; the gate opens without
    // agreeing to a complexity nobody stated (lead decision 4, fix wave: was 'goAhead').
    expect(all.map((d) => d.move)).toEqual(['askComplexity', 'ack', 'silent', 'silent', 'askWalkthrough']);
  });
});
