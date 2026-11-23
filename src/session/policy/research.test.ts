// docs/interview-research.md, finding by finding: what twenty real interviews showed, walked
// through the engine as scripted sessions. The other test files follow SPEC section 4 rule by
// rule; this one follows the research, so each of its nine findings has a session that proves it.

import { describe, expect, it } from 'vitest';
import type { Decision, Policy, PolicyEvent, PolicyInit } from '@/contracts';
import {
  BRUTE, OPTIMAL, PROBLEM, begin, failing, initWith, judged, moves, play, problemWith, review, reviewed, said, spoken,
  typed,
} from './testkit';

const COLLABORATIVE = initWith({ strictness: 'collaborative' });
const tick = (at: number): PolicyEvent => ({ kind: 'tick', at });
const done = (at: number): PolicyEvent => ({ kind: 'doneButton', at });
const run = (at: number): PolicyEvent => ({ kind: 'run', at, ok: true });
const count = (decisions: Decision[], move: Decision['move']): number => decisions.filter((d) => d.move === move).length;

/** Plays the events and returns every decision of the session so far, the opening included. */
function session(init: PolicyInit | undefined, events: PolicyEvent[]): { p: Policy; all: Decision[] } {
  const p = begin(init);
  return { p, all: play(p, events) };
}

describe('1. there is a skeleton, but the order is different every time', () => {
  it('complexity before coding, while coding, or only after the tests: asked at most once, never again at the end', () => {
    // Before coding, unprompted.
    const before = session(undefined, [
      said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), said(150, 'tracing'),
      done(200), judged(201), reviewed(204),
    ]);
    expect(count(before.all, 'askComplexity')).toBe(0);
    expect(before.all.at(-1)?.move).toBe('followUp');

    // Asked before coding, waved off with "let me code it", then stated while coding.
    const during = session(undefined, [
      said(60, 'approach', { approach: OPTIMAL }), said(70, 'startCoding'), typed(100),
      said(140, 'complexity', { time: 'O(n)', space: 'O(k)' }), said(150, 'tracing'), done(200), judged(201), reviewed(204),
    ]);
    expect(moves(during.all)).toEqual(['askComplexity', 'goAhead', 'silent', 'silent', 'silent', 'silent', 'silent', 'followUp']);

    // Never mentioned: asked once, after the tests pass, and not again.
    const after = session(COLLABORATIVE, [
      typed(100), run(150), done(200), judged(201), reviewed(204),
      said(215, 'complexity', { time: 'O(n)', space: 'O(k)' }), said(230, 'edgeCase', { edgeIds: ['empty'] }),
    ]);
    expect(count(after.all, 'askComplexity')).toBe(1);
    expect(spoken(after.all)).toContain("Good. What's the time and space complexity?");
    expect(after.all.at(-1)?.move).toBe('followUp');
  });

  it('edge cases come from the candidate; the strict interviewer does not remind, and what was missed stays uncovered', () => {
    const { p, all } = session(undefined, [
      said(30, 'question', { edgeIds: ['empty'] }), said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }),
      typed(100), said(150, 'tracing'), done(200), judged(201), reviewed(204),
    ]);
    expect(count(all, 'askOtherCases')).toBe(0);
    expect(p.view().edgeIdsCovered).toEqual(['empty']);
    // Four of the five cases in the notes were never raised: that is for the report, not for now.
    expect(spoken(all).join(' ')).not.toMatch(/case|abba|same character|unique/i);
  });

  it('a changed constraint or a variant arrives as a follow-up once the code works, not before', () => {
    const { all } = session(undefined, [
      said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), said(150, 'tracing'),
      done(200), judged(201), reviewed(204),
    ]);
    expect(count(all.slice(0, -1), 'followUp')).toBe(0);
    const kinds = (all.at(-1)?.followUp?.candidates ?? []).map((i) => PROBLEM.hidden.followUps[i]?.kind);
    expect(kinds).toEqual(expect.arrayContaining(['variant', 'scale', 'constraint']));
  });

  // The research (#6, minute 10) has the interviewer restate the requirement the moment a misread
  // shows. The move exists in the contract ('restate'), but no classifier tells the policy that the
  // candidate misread the problem, so the engine cannot do it yet.
  it.todo('restates the requirement when the candidate has misread the problem');
});

describe('2. brute force: nobody ever asks for it to be written', () => {
  it('straight to the optimal approach: accepted as it is, at most one question about the complexity', () => {
    const { all } = session(undefined, [said(60, 'approach', { approach: OPTIMAL }), said(70, 'complexity', { time: 'O(n)', space: 'O(k)' })]);
    expect(moves(all)).toEqual(['askComplexity', 'goAhead']);
    expect(spoken(all).join(' ')).not.toMatch(/brute|simpler|first/i);
  });

  it('brute force first: the complexity, then "Can you do better?"; pushing again names the wasted work', () => {
    const { all } = session(undefined, [
      said(60, 'approach', { approach: BRUTE }),
      said(70, 'complexity', { time: 'O(n^2)' }),
    ]);
    expect(spoken(all)).toEqual(['What would be the time and space complexity?', 'That works. Can you do better?']);

    // They code it anyway; it works but is slow, twice. The second push says what is being wasted.
    const p = begin();
    const coded = play(p, [
      said(60, 'approach', { approach: BRUTE, time: 'O(n^2)' }), said(70, 'startCoding'), typed(100), run(150),
      done(200), judged(201, { tooSlow: true }), typed(300), run(310), done(320), judged(321, { tooSlow: true }, 2),
    ]);
    expect(spoken(coded)).toEqual([
      'That works. Can you do better?',
      'Sure, go ahead.',
      "It's correct. With up to 100,000 characters, how long would this take? Can you do better?",
      "It's still slow on a large input. You look at the same characters again for every starting point. Can you avoid that?",
    ]);
    // Permission was given when they asked for it. At no point were they asked to write it.
    for (const line of spoken(coded)) expect(line).not.toMatch(/\b(code|write|implement|type)\b.*\b(brute|simple)/i);
  });

  it('wrote a working but slow solution without discussing it: left to finish, checked that it runs, then asked to optimise', () => {
    const { p, all } = session(COLLABORATIVE, [
      typed(60), said(90, 'thinking'), typed(140, 10, 300), run(180), done(200), judged(201, { tooSlow: true }),
    ]);
    // Not one word while they write.
    expect(moves(all.slice(0, -1))).toEqual(['silent', 'silent', 'silent', 'silent', 'silent']);
    expect(all.at(-1)).toMatchObject({
      move: 'pushOptimize', say: "It's correct. With up to 100,000 characters, how long would this take? Can you do better?",
    });
    expect(p.view().checklist.hiddenTests?.detail).toBe('v1: correct, but too slow on a large input');
  });

  it('stuck with nothing at all: hints, and at fifteen minutes "something working first" as a rescue, never as a demand', () => {
    const { all } = session(undefined, [said(600, 'stuck'), said(1200, 'stuck'), tick(1350), said(1700, 'thinking'), tick(1800)]);
    // Two hints they asked for, one more at half time because there is still no approach, then the rescue.
    expect(moves(all)).toEqual(['hint', 'hint', 'hint', 'silent', 'scopeCut']);
    expect(all.map((d) => d.hintLevel)).toEqual([2, 3, 4, null, null]);
    expect(all.at(-1)?.say).toBe("Let's get something working first, maybe the simpler approach.");
    for (const line of spoken(all)) expect(line).not.toMatch(/brute/i);
  });
});

describe('3. the go-ahead before coding', () => {
  it('agrees the approach first, and says so before any code is written', () => {
    const { p, all } = session(undefined, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' })]);
    expect(all[0]).toMatchObject({ move: 'goAhead', say: 'Sounds good. Go ahead and code it.' });
    expect(p.view()).toMatchObject({ phase: 'discussing', checklist: { approach: { by: 'candidate' } } });
  });

  it('strict: an idea that cannot be followed is walked through with the example before any go-ahead', () => {
    const { all } = session(undefined, [
      said(60, 'approach', { approach: { id: null, quality: 'unclear' } }),
      said(90, 'tracing'),
      said(120, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }),
    ]);
    expect(spoken(all)).toEqual(['Can you walk me through that with the example?', 'Sounds good. Go ahead and code it.']);
  });

  it('starting to write with no approach: one interviewer asks first, the other lets it run, and the cost shows later', () => {
    const strict = session(undefined, [typed(60)]);
    expect(strict.all[0]).toMatchObject({ move: 'askApproachFirst', say: 'Before you code, can you walk me through your approach?' });

    const lenient = session(COLLABORATIVE, [typed(60), typed(140, 10, 300), run(180), done(200), judged(201), reviewed(204)]);
    expect(count(lenient.all, 'askApproachFirst')).toBe(0);
    // The review can tell which approach the code uses, but "Approach agreed" was never earned.
    expect(lenient.p.view().approach).toEqual(OPTIMAL);
    expect(lenient.p.view().checklist.approach).toBeUndefined();
  });
});

describe('4. while the candidate codes, the interviewer hardly speaks', () => {
  it('ten minutes of typing, narrating, tracing and second thoughts: silence, except to answer a question or give the time', () => {
    const p = begin();
    play(p, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' })]);
    const coding = play(p, [
      typed(100, 4, 120), said(110, 'thinking'), typed(150, 6, 180), said(160, 'approach', { approach: { id: 'window-set', quality: 'optimal' } }),
      said(190, 'smallTalk'), typed(220, 8, 240), said(240, 'edgeCase', { edgeIds: ['left-backwards'] }), said(260, 'unsure'),
      typed(290, 9, 280), said(300, 'complexity', { time: 'O(n)' }), said(320, 'answer'), typed(350, 10, 310),
      run(380), said(400, 'tracing', { edgeIds: ['empty'] }), typed(430, 10, 318), said(450, 'thinking'),
      typed(500, 10, 322), typed(560, 11, 340), said(600, 'thinking'), typed(660, 11, 345),
    ]);
    expect(coding.every((d) => d.move === 'silent' && d.say === null)).toBe(true);
    // The two things that do get a reply.
    expect(p.dispatch(said(670, 'timeAsk'))).toMatchObject({ move: 'timeAnswer', say: 'We have about 35 minutes left.' });
    expect(p.dispatch(said(690, 'question'))).toMatchObject({ move: 'answer', effects: ['answerQuestion'] });
    // And all of it was heard: the checklist kept up without a word.
    expect(p.view().edgeIdsCovered).toEqual(['left-backwards', 'empty']);
    expect(p.view().checklist.verify?.detail).toBe('ran the examples · traced empty string yourself');
  });

  // An obvious logic flaw is pointed out as it is written. The policy sees only the size of the code
  // until "I'm done" (the hidden tests are the first look at what it does), so it cannot yet.
  it.todo('points out an obvious logic flaw while it is being written');

  // "Don't worry about typing", "just assume we have it": the research's interviewers take load off
  // a candidate who is fussing over details. No classifier category says "fussing", so no rule yet.
  it.todo('takes load off a candidate who is stuck on a detail ("just assume we have it")');
});

describe('5. after "I\'m done"', () => {
  it('"can you walk me through a test case?", unless they are already doing that', () => {
    const cold = session(undefined, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), done(200), judged(201)]);
    expect(cold.all.at(-1)).toMatchObject({ move: 'askWalkthrough', say: 'Can you walk me through it with an example?' });

    const traced = session(undefined, [
      said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), said(180, 'tracing'), done(200), judged(201),
    ]);
    expect(count(traced.all, 'askWalkthrough')).toBe(0);
  });

  it('on paper (no Run button) tracing by hand is all the verification there is, and it is enough', () => {
    const { p, all } = session(initWith({ allowRun: false }), [
      said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100),
      said(180, 'tracing', { edgeIds: ['left-backwards'] }), done(200), judged(201), reviewed(204),
    ]);
    expect(count(all, 'askWalkthrough')).toBe(0);
    expect(p.view().checklist.verify).toMatchObject({ by: 'candidate', detail: 'traced "abba" yourself' });
  });

  it('a candidate who will not test further is handed a failing input', () => {
    const { p, all } = session(undefined, [
      said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), done(200), failing(201),
      said(210, 'answer'),
    ]);
    expect(spoken(all).slice(-2)).toEqual([
      'Can you walk me through it with an example?', 'Let\'s try one input. What does your code return for "abba"?',
    ]);
    // Declining is on the record: "Traced or tested by hand" stays open.
    expect(p.view().checklist.verify).toBeUndefined();
  });

  it('a bug: strict gives the input, collaborative says what to expect, and short on time both are direct', () => {
    const upTo = (init: PolicyInit | undefined, at: number): Decision | undefined => session(init, [
      said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), run(at - 20), done(at), failing(at + 1),
    ]).all.at(-1);
    expect(upTo(undefined, 200)?.say).toBe('Let\'s try one input. What does your code return for "abba"?');
    expect(upTo(COLLABORATIVE, 200)?.say).toBe('Take a look at "abba". I\'d expect 2 there. What does your code do?');
    expect(upTo(undefined, 2300)?.say).toBe('Take a look at "abba". I\'d expect 2 there. What does your code do?');
    for (const d of [upTo(undefined, 200), upTo(COLLABORATIVE, 200), upTo(undefined, 2300)]) {
      expect(d?.say).not.toMatch(/wrong|incorrect|bug|mistake/i);
    }
  });
});

describe('6. hints come one rung at a time, and each one counts', () => {
  it('confirm the direction, lead, narrow, name the technique, give the key step; then there is nothing more', () => {
    const p = begin();
    play(p, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100)]);
    const hints = play(p, [200, 300, 400, 500, 600, 700].map((at) => said(at, 'stuck')));
    const ladder = PROBLEM.hidden.hints;
    expect(hints.map((d) => [d.hintLevel, d.say])).toEqual([
      [1, "You're on the right track."], [2, ladder.leading], [3, ladder.narrower], [4, ladder.technique], [5, ladder.keyStep],
      [null, "That's all the hints I can give. Take your time, and try it on the example."],
    ]);
    expect(p.view()).toMatchObject({ hintLevel: 5, checklist: { hintsUsed: 5 } });
  });

  it('"can you do better?" and "where are you stuck?" are not hints', () => {
    const { p } = session(undefined, [
      said(60, 'approach', { approach: BRUTE, time: 'O(n^2)' }), said(70, 'startCoding'), typed(100), tick(190), typed(200, 10, 300),
    ]);
    expect(p.view()).toMatchObject({ hintLevel: 0, checklist: { hintsUsed: 0 } });
  });
});

describe('7. what happens after the code works depends on the time left', () => {
  const solved = (at: number): PolicyEvent[] => [
    said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), typed(at - 60, 10, 300),
    said(at - 20, 'tracing'), done(at), judged(at + 1), reviewed(at + 4),
  ];

  it('plenty of time: two different follow-ups, which may be coded', () => {
    const { p, all } = session(undefined, solved(600));
    expect(all.at(-1)).toMatchObject({ move: 'followUp', followUp: { verbalOnly: false } });
    const more = play(p, [{ kind: 'followUpAsked', at: 606, index: 0 }, said(700, 'answer'), tick(704)]);
    expect(more.at(-1)).toMatchObject({ move: 'followUp', say: "Let's try one more.", followUp: { candidates: [1, 2, 3, 4], verbalOnly: false } });
  });

  it('about ten minutes left: one follow-up, talked through, not coded', () => {
    const { p, all } = session(undefined, [...solved(2040).slice(0, 3), tick(2100), ...solved(2140).slice(3)]);
    expect(all.at(-1)).toMatchObject({
      move: 'followUp', followUp: { verbalOnly: true },
      say: "Nice. We're short on time, so just talk me through this one. No need to code it.",
    });
    const rest = play(p, [{ kind: 'followUpAsked', at: 2150, index: 1 }, said(2200, 'answer'), tick(2204)]);
    expect(moves(rest)).toEqual(['silent', 'ackFollowUp', 'selfAssess']);
  });

  it('time up: stop there, even if the walkthrough was still to come', () => {
    const p = begin();
    play(p, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), tick(2100), typed(2600, 10, 300), done(2690), judged(2691)]);
    expect(p.view().pending).toBe('walkthrough');
    expect(p.dispatch(tick(2700))).toMatchObject({ move: 'selfAssess', say: "We're out of time, so let's stop here. How do you think it went?" });
    expect(p.view().checklist.verify).toBeUndefined();
  });
});

describe('8. the wrap-up', () => {
  it('first "how do you think it went?", then "any questions for me?", then the report', () => {
    const p = begin();
    play(p, [
      said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), said(180, 'tracing'), done(200),
      judged(201), reviewed(204), { kind: 'followUpAsked', at: 206, index: 0 }, said(300, 'answer'), tick(304),
      { kind: 'followUpAsked', at: 306, index: 1 }, said(400, 'answer'),
    ]);
    const ending = play(p, [tick(404), said(420, 'answer'), said(440, 'question'), said(470, 'smallTalk')]);
    expect(moves(ending)).toEqual(['selfAssess', 'wrapUp', 'answer', 'ack']);
    expect(spoken(ending)).toEqual([
      "That's all I had. How do you think it went?",
      'Thanks. Do you have any questions for me before we wrap up?',
      'Thanks for your time. Your report is next.',
    ]);
    expect(ending.at(-1)?.effects).toEqual(['finish']);
  });
});

describe('9. unlike the AI interviewer in the research', () => {
  it('"is this right?" is not answered with a yes: the policy gives no go-ahead and agrees no approach on a question', () => {
    const p = begin();
    const d = p.dispatch(said(60, 'question', { also: ['approach'], approach: OPTIMAL }));
    // The words come from the clarification task, which deflects; nothing here confirms anything.
    expect(d).toMatchObject({ move: 'answer', say: null, effects: ['answerQuestion'] });
    expect(p.view()).toMatchObject({ approach: null, pending: null });
    expect(p.view().checklist.approach).toBeUndefined();
    // The go-ahead comes when they commit to it themselves.
    expect(p.dispatch(said(90, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' })).move).toBe('goAhead');
  });

  it('questions a complexity that does not fit, before coding and against the code', () => {
    const p = begin();
    expect(p.dispatch(said(60, 'approach', { approach: OPTIMAL, time: 'O(log n)', space: 'O(k)' }))).toMatchObject({
      move: 'challengeComplexity', say: 'Are you sure about the time complexity? Walk me through how you got that.',
    });
    // They insist, code it, and it passes: the review of the code disagrees with the space they now claim.
    const rest = play(p, [
      said(80, 'answer'), typed(100), said(150, 'complexity', { space: 'O(1)' }), said(180, 'tracing'),
      done(200), judged(201), reviewed(204, review({ time: 'O(n)', space: 'O(k)' })),
    ]);
    expect(rest.at(-1)?.say).toBe('Are you sure about the space complexity? Walk me through how you got that.');
  });

  it('keeps the time without being asked, and checks in on a silent candidate instead of waiting forever', () => {
    const p = begin();
    play(p, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100)]);
    expect(p.dispatch(tick(190)).move).toBe('checkIn');
    play(p, [typed(2090, 10, 300)]);
    expect(p.dispatch(tick(2100))).toMatchObject({ move: 'timeWarning', say: 'We have about 10 minutes left.' });
    play(p, [typed(2690, 10, 310)]);
    expect(p.dispatch(tick(2700)).move).toBe('selfAssess');
  });

  it('does not stop at "it works": a variant follows, and code that only looks optimal gets pushed', () => {
    const p = begin(initWith({}, {}, problemWith((notes) => {
      notes.approaches.push({
        id: 'sort-first', name: 'sorting first', summary: 'Sort, then scan.', time: 'O(n log n)', space: 'O(n)',
        tier: 'better', keywords: ['sort'], nudge: 'You sort the whole input first. Do you need the order?',
      });
    })));
    const all = play(p, [
      said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), said(180, 'tracing'), done(200), judged(201),
      reviewed(204, review({ optimal: false, time: 'O(n log n)', space: 'O(n)', approachId: 'sort-first' })),
      said(215, 'answer'), said(225, 'answer'),
    ]);
    // Claimed O(n), wrote O(n log n): questioned, then asked to do better, with the waste named.
    expect(spoken(all).slice(1)).toEqual([
      'Are you sure about the time complexity? Walk me through how you got that.',
      'It works. You sort the whole input first. Do you need the order?',
      'Okay, take your time.',
    ]);
  });
});
