// SPEC 4.3, 4.5, 4.6: being stuck, the hint ladder, and the clock.

import { describe, expect, it } from 'vitest';
import type { Policy, PolicyEvent } from '@/contracts';
import { BRUTE, OPTIMAL, PROBLEM, begin, initWith, judged, play, review, said, strictPolicy, typed } from './testkit';

const tick = (at: number): PolicyEvent => ({ kind: 'tick', at });
const hints = PROBLEM.hidden.hints;

/** Optimal approach agreed at t = 10 and code under way at t = 20. */
function coding(p: Policy = begin()): Policy {
  play(p, [said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20)]);
  return p;
}

describe('the hint ladder', () => {
  it('goes one rung at a time from the leading question to the key step, then says once that it is used up', () => {
    const p = begin();
    const decisions = play(p, [10, 20, 30, 40, 50, 60].map((at) => said(at, 'stuck')));
    expect(decisions.slice(0, 4).map((d) => [d.move, d.hintLevel, d.say, d.rephrase])).toEqual([
      ['hint', 2, hints.leading, 'hint'],
      ['hint', 3, hints.narrower, 'hint'],
      ['hint', 4, hints.technique, 'hint'],
      ['hint', 5, hints.keyStep, 'hint'],
    ]);
    expect(decisions[4]).toMatchObject({ move: 'ack', hintLevel: null, say: "That's all the hints I can give. Take your time, and try it on the example." });
    expect(decisions[5]).toMatchObject({ move: 'silent', tag: 'stuck' });
    expect(p.view()).toMatchObject({ hintLevel: 5, checklist: { hintsUsed: 4 } });
  });

  it('starts with "you\'re on the right track" only when they are', () => {
    const p = coding();
    expect(p.dispatch(said(30, 'stuck'))).toMatchObject({ move: 'hint', hintLevel: 1, say: "You're on the right track." });
    expect(p.dispatch(said(40, 'stuck'))).toMatchObject({ hintLevel: 2, say: hints.leading });
    const brute = begin();
    play(brute, [said(10, 'approach', { approach: BRUTE, time: 'O(n^2)' })]);
    expect(brute.dispatch(said(30, 'stuck')).hintLevel).toBe(2);
  });

  it('never goes beyond the configured maximum', () => {
    const p = begin(initWith({}, { maxHintLevel: 3 }));
    const levels = play(p, [10, 20, 30, 40].map((at) => said(at, 'stuck'))).map((d) => d.hintLevel);
    expect(levels).toEqual([2, 3, null, null]);
    expect(p.view().hintLevel).toBe(3);
  });
});

describe('being stuck', () => {
  it('ninety quiet seconds: a check-in; ninety more: a hint anyway; then the interviewer waits', () => {
    const p = coding();
    expect(p.dispatch(tick(109)).move).toBe('silent');
    const checkIn = p.dispatch(tick(110));
    expect(checkIn).toMatchObject({ move: 'checkIn', say: "Want to talk me through where you're stuck?", hintLevel: null });
    expect(p.view().pending).toBe('checkIn');
    expect(p.dispatch(tick(199)).move).toBe('silent');
    expect(p.dispatch(tick(200))).toMatchObject({ move: 'hint', hintLevel: 1 });
    expect(play(p, [tick(290), tick(380), tick(900)]).map((d) => d.move)).toEqual(['silent', 'silent', 'silent']);
    // Silent since t = 20: all of it counts as stuck time.
    expect(p.view().checklist.stuckSec).toBe(880);
    expect(p.view().checklist.hintsUsed).toBe(1);
  });

  it('their reply to the check-in earns the hint; small talk and going back to typing do not', () => {
    const replied = coding();
    replied.dispatch(tick(110));
    expect(replied.dispatch(said(115, 'thinking'))).toMatchObject({ move: 'hint', tag: 'thinking aloud' });

    const polite = coding();
    polite.dispatch(tick(110));
    expect(polite.dispatch(said(115, 'smallTalk')).move).toBe('silent');
    expect(polite.view().pending).toBeNull();

    const typing = coding();
    typing.dispatch(tick(110));
    typing.dispatch(typed(115, 10, 300));
    expect(typing.view().pending).toBeNull();
    expect(typing.dispatch(said(120, 'thinking')).move).toBe('silent');
  });

  it('a new plan in reply to the check-in is answered, not hinted at, even with code on the screen', () => {
    const p = begin();
    play(p, [said(10, 'approach', { approach: BRUTE, time: 'O(n^2)' }), said(20, 'startCoding'), typed(30), tick(120)]);
    expect(p.view().pending).toBe('checkIn');
    const d = p.dispatch(said(125, 'approach', { approach: OPTIMAL }));
    expect(d).toMatchObject({ move: 'goAhead', say: 'Sounds good. Go ahead and code it.', hintLevel: null });
    expect(p.view().checklist.hintsUsed).toBe(0);
  });

  it('a second quiet spell after an unanswered check-in gets a hint, not the same question again', () => {
    const p = coding();
    expect(p.dispatch(tick(110)).move).toBe('checkIn');
    p.dispatch(typed(120, 10, 300));
    expect(p.dispatch(tick(210))).toMatchObject({ move: 'hint', hintLevel: 1 });
    // A new spell after that hint starts with a check-in again.
    p.dispatch(typed(220, 11, 320));
    expect(p.dispatch(tick(310)).move).toBe('checkIn');
  });

  it('the interviewer\'s own line restarts the wait', () => {
    const p = coding();
    p.dispatch(said(60, 'question'));
    expect(p.dispatch(tick(149)).move).toBe('silent');
    expect(p.dispatch(tick(150)).move).toBe('checkIn');
  });

  it('does not apply while the tests run, during a follow-up or in the wrap-up', () => {
    const p = coding();
    play(p, [said(30, 'tracing'), { kind: 'doneButton', at: 40 }]);
    expect(p.dispatch(tick(80)).move).toBe('silent');
    play(p, [judged(81), { kind: 'reviewed', at: 84, review: review() }]);
    expect(p.view().phase).toBe('followUp');
    // No check-in and no hint for a follow-up, and thinking about it is not "stuck time".
    expect(p.dispatch(tick(250)).move).toBe('silent');
    expect(p.view().checklist.stuckSec).toBe(0);
  });
});

describe('the clock', () => {
  it('half the time gone and no approach yet: one hint, once', () => {
    const p = begin();
    play(p, [said(1300, 'thinking'), tick(1349)]);
    expect(p.dispatch(tick(1350))).toMatchObject({ move: 'hint', hintLevel: 2 });
    expect(p.dispatch(tick(1351)).move).toBe('silent');
    const withApproach = coding();
    play(withApproach, [typed(1300, 10, 300)]);
    expect(withApproach.dispatch(tick(1350)).move).toBe('silent');
  });

  it('fifteen minutes left and not writing yet: "let\'s get something working first"', () => {
    const p = begin();
    play(p, [tick(1350), said(1790, 'thinking')]);
    expect(p.dispatch(tick(1800))).toMatchObject({ move: 'scopeCut', say: "Let's get something working first, maybe the simpler approach." });
    expect(p.dispatch(tick(1801)).move).toBe('silent');
    const busy = coding();
    busy.dispatch(typed(1795, 10, 300));
    expect(busy.dispatch(tick(1800)).move).toBe('silent');
  });

  it('ten minutes left: the warning, exactly once, and follow-ups become verbal-only', () => {
    const p = coding();
    p.dispatch(typed(2095, 10, 300));
    expect(p.view().verbalOnly).toBe(false);
    expect(p.dispatch(tick(2100))).toMatchObject({ move: 'timeWarning', say: 'We have about 10 minutes left.', rephrase: 'none' });
    expect(p.view().verbalOnly).toBe(true);
    expect(p.dispatch(tick(2101)).move).toBe('silent');
    const followUp = play(p, [said(2140, 'tracing'), { kind: 'doneButton', at: 2150 }, judged(2151), { kind: 'reviewed', at: 2154, review: review() }]).at(-1);
    expect(followUp).toMatchObject({
      move: 'followUp', followUp: { verbalOnly: true },
      say: "Nice. We're short on time, so just talk me through this one. No need to code it.",
    });
  });

  it('does not repeat the warning to someone who just asked for the time', () => {
    const p = coding();
    expect(p.dispatch(said(2099, 'timeAsk'))).toMatchObject({ move: 'timeAnswer', say: 'We have about 10 minutes left.', tag: 'question' });
    expect(p.dispatch(tick(2100)).move).toBe('silent');
    expect(p.view().verbalOnly).toBe(true);
  });

  it('answers "how much time do we have?" with the rounded time left', () => {
    const p = coding();
    expect(p.dispatch(said(1500, 'timeAsk'))).toMatchObject({ move: 'timeAnswer', say: 'We have about 20 minutes left.', rephrase: 'none' });
  });

  it('under about five minutes there is no follow-up: straight to the self-assessment', () => {
    const p = coding();
    play(p, [typed(2095, 10, 300), tick(2100), said(2440, 'tracing'), { kind: 'doneButton', at: 2450 }, judged(2451)]);
    expect(p.dispatch({ kind: 'reviewed', at: 2454, review: review() })).toMatchObject({
      move: 'selfAssess', say: "That's all I had. How do you think it went?",
    });
  });

  it('time up: stops whatever was in progress; a result that arrives afterwards is kept but not discussed', () => {
    const p = coding();
    play(p, [typed(2095, 10, 300), tick(2100), typed(2690, 10, 310), { kind: 'doneButton', at: 2698 }]);
    const stop = p.dispatch(tick(2700));
    expect(stop).toMatchObject({ move: 'selfAssess', say: "We're out of time, so let's stop here. How do you think it went?", rephrase: 'none' });
    expect(p.view()).toMatchObject({ phase: 'wrapUp', pending: 'selfAssess' });
    const late = p.dispatch(judged(2702));
    expect(late).toMatchObject({ move: 'silent', effects: [] });
    expect(late.checks[0]).toMatchObject({ item: 'hiddenTests', state: { detail: '12 / 12 on the first try' } });
  });

  it('a config with odd checkpoints is cleaned up rather than trusted', () => {
    const p = begin(initWith({}, { totalSec: 600, warnAtSecLeft: [900, 600, Number.NaN, -5, 120], stuckAfterSec: Number.NaN }));
    play(p, [said(100, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(110), typed(470, 10, 300)]);
    expect(p.dispatch(tick(480))).toMatchObject({ move: 'timeWarning', say: 'We have about 2 minutes left.' });
  });
});

describe('practice mode and other formats', () => {
  const PRACTICE = initWith({ format: 'practice' }, { totalSec: null });

  it('the opening gives no length, and there are no time lines however long it takes', () => {
    const p = strictPolicy(PRACTICE);
    expect(p.dispatch({ kind: 'start', at: 0 })).toMatchObject({
      move: 'opening',
      rephrase: 'none',
      say: "Hi, thanks for joining. Here's the problem: given a string, find the length of the longest substring "
        + 'with no repeating characters. Feel free to ask questions, and think out loud as you go.',
    });
    play(p, [said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20)]);
    const moves = [5000, 9000, 20000].flatMap((at) => play(p, [typed(at - 5, 10, 300), tick(at)])).map((d) => d.move);
    expect(moves).toEqual(['silent', 'silent', 'silent', 'silent', 'silent', 'silent']);
    expect(p.view().verbalOnly).toBe(false);
    expect(p.dispatch(said(20010, 'timeAsk')).say).toBe("There's no time limit in practice mode. Take your time.");
  });

  it('a brute force is still pushed on, however late it is', () => {
    const p = begin(PRACTICE);
    expect(p.dispatch(said(9000, 'approach', { approach: BRUTE, time: 'O(n^2)' })).move).toBe('pushOptimize');
  });

  it('the Meta format says 40 minutes', () => {
    const p = strictPolicy(initWith({ format: 'meta' }, { totalSec: 40 * 60 }));
    expect(p.dispatch({ kind: 'start', at: 0 }).say).toContain('We have 40 minutes.');
  });
});
