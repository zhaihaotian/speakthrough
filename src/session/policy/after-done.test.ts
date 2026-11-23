// SPEC 4.4: after "I'm done" the interviewer asks only for what the checklist still lacks.

import { describe, expect, it } from 'vitest';
import type { Policy, PolicyEvent } from '@/contracts';
import {
  ABBA, BRUTE, OPTIMAL, begin, failing, initWith, judged, play, problemWith, review, reviewed, said, spoken, typed,
  unjudged,
} from './testkit';

const COLLABORATIVE = initWith({ strictness: 'collaborative' });
const done = (at: number): PolicyEvent => ({ kind: 'doneButton', at });

/** Optimal approach with both complexities agreed, and the code written by t = 100. */
function coded(p: Policy = begin()): Policy {
  play(p, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100)]);
  return p;
}

describe('step 2: the walkthrough', () => {
  it('is asked when nothing was traced or run, and the pipeline goes on once they trace', () => {
    const p = coded();
    const asked = play(p, [done(200), judged(201)]).at(-1);
    expect(asked).toMatchObject({ move: 'askWalkthrough', say: 'Can you walk me through it with an example?', effects: [] });
    expect(p.view()).toMatchObject({ pending: 'walkthrough', phase: 'afterDone' });
    const traced = p.dispatch(said(220, 'answer', { also: ['tracing'] }));
    expect(traced).toMatchObject({ move: 'silent', effects: ['review'] });
    expect(traced.checks.find((c) => c.item === 'verify')?.state).toMatchObject({ by: 'interviewer', detail: 'traced an example when asked' });
    expect(p.dispatch(reviewed(223)).move).toBe('followUp');
  });

  it('is not asked when they traced after their last edit', () => {
    const p = coded();
    const decisions = play(p, [said(150, 'tracing'), done(200), judged(201)]);
    expect(decisions.at(-1)).toMatchObject({ move: 'silent', effects: ['review'] });
  });

  it('is asked when the only trace was of the idea, before the code existed', () => {
    const p = begin();
    play(p, [said(40, 'tracing'), said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100)]);
    expect(play(p, [done(200), judged(201)]).at(-1)?.move).toBe('askWalkthrough');
  });

  it('comes before the failing input for a candidate who never checked anything; declining it moves on', () => {
    const p = coded();
    expect(play(p, [done(200), failing(201)]).at(-1)?.move).toBe('askWalkthrough');
    // "No, I'm done": same code, so no second run of the tests; the failing input is next.
    const declined = p.dispatch(said(210, 'done'));
    expect(declined).toMatchObject({ move: 'askFailingInput', effects: [] });
    expect(p.view().checklist.verify).toBeUndefined();
  });

  it('running the examples answers it too', () => {
    const p = coded();
    play(p, [done(200), judged(201)]);
    const ran = p.dispatch({ kind: 'run', at: 215, ok: true });
    expect(ran.effects).toEqual(['review']);
    expect(ran.checks[0]?.state.detail).toBe('ran the examples when asked');
  });

  it('fixing a typo after the trace does not undo it; a real edit does', () => {
    const typo = coded();
    const kept = play(typo, [said(150, 'tracing'), typed(160, 9, 286), done(200), judged(201)]).at(-1);
    expect(kept).toMatchObject({ move: 'silent', effects: ['review'] });
    const rewrite = coded();
    const stale = play(rewrite, [said(150, 'tracing'), typed(160, 11, 330), done(200), judged(201)]).at(-1);
    expect(stale?.move).toBe('askWalkthrough');
  });

  it('an edit reported a moment after "I\'m done" is still the submitted code, not a new version', () => {
    const p = coded();
    play(p, [done(200), typed(202, 12, 400)]);
    expect(p.view().phase).toBe('afterDone');
    expect(p.dispatch(judged(203)).move).toBe('askWalkthrough');
  });

  it('a real edit while it is pending drops the result: the next "done" judges the new code', () => {
    const p = coded();
    play(p, [done(200), failing(201)]);
    expect(p.dispatch(typed(230, 11, 340)).move).toBe('silent');
    expect(p.view()).toMatchObject({ phase: 'coding', pending: null });
    expect(p.dispatch(done(260)).effects).toEqual(['judge']);
  });
});

describe('step 3: a failing test', () => {
  it('strict asks what the code returns; collaborative names the input and the expected value', () => {
    const strict = coded();
    const s = play(strict, [said(150, 'tracing'), done(200), failing(201)]).at(-1);
    expect(s).toMatchObject({ move: 'askFailingInput', say: 'Let\'s try one input. What does your code return for "abba"?', rephrase: 'none' });
    expect(strict.view()).toMatchObject({ phase: 'coding', pending: 'failingInput' });

    const collaborative = coded(begin(COLLABORATIVE));
    const c = play(collaborative, [said(150, 'tracing'), done(200), failing(201)]).at(-1);
    expect(c).toMatchObject({ move: 'pointAtBug', say: 'Take a look at "abba". I\'d expect 2 there. What does your code do?' });
  });

  it('the same failure coming back gets more direct each time, never the same line twice', () => {
    const p = coded();
    p.dispatch(said(150, 'tracing'));
    const lines: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const d = play(p, [done(200 + i * 20), failing(201 + i * 20, ABBA, i + 1)]).at(-1);
      expect(d?.move).toBe(i === 0 ? 'askFailingInput' : 'pointAtBug');
      lines.push(d?.say ?? '');
    }
    for (let i = 1; i < lines.length; i += 1) expect(lines[i]).not.toBe(lines[i - 1]);
    for (const line of lines) {
      expect(line).toContain('"abba"');
      expect(line).not.toMatch(/wrong|incorrect/i);
    }
    expect(lines[1]).toBe('Take a look at "abba". I\'d expect 2 there. What does your code do?');
    expect(lines[2]).toBe('For "abba", your code returns 3 and I\'d expect 2. Can you trace that input line by line?');
  });

  it('with under ten minutes left even the strict interviewer is direct', () => {
    const p = coded();
    const d = play(p, [said(2150, 'tracing'), done(2200), failing(2201)]).at(-1);
    expect(d).toMatchObject({ move: 'pointAtBug', say: 'Take a look at "abba". I\'d expect 2 there. What does your code do?' });
  });

  it('code that does not load: asked to check it; the collaborative interviewer reads out the error', () => {
    const error = 'Traceback (most recent call last):\n  File "<exec>", line 5\nSyntaxError: invalid syntax (line 5)';
    const strict = coded();
    const s = play(strict, [done(200), judged(201, { passed: 0, allPassed: false, error })]).at(-1);
    expect(s).toMatchObject({ move: 'pointAtBug', say: "I don't think this runs as written. Can you check it?" });
    // Code that does not run covers nothing.
    expect(s?.checks).toEqual([]);
    expect(strict.view().checklist.hiddenTests).toBeUndefined();
    expect(strict.view().phase).toBe('coding');
    // Second time the strict interviewer names the error too.
    const again = play(strict, [done(230), judged(231, { passed: 0, allPassed: false, error }, 2)]).at(-1);
    expect(again?.say).toBe("It still doesn't run. The error says: SyntaxError: invalid syntax (line 5).");

    const collaborative = coded(begin(COLLABORATIVE));
    const c = play(collaborative, [done(200), judged(201, { passed: 0, allPassed: false, error })]).at(-1);
    expect(c?.say).toBe("I don't think this runs as written. Here's the error: SyntaxError: invalid syntax (line 5).");
  });

  it('an edge case the candidate raised early stays theirs, and with passing tests "abba" is never asked', () => {
    const p = coded();
    const decisions = play(p, [
      said(120, 'edgeCase', { edgeIds: ['left-backwards'] }), said(150, 'tracing'), done(200), judged(201), reviewed(204),
    ]);
    expect(spoken(decisions).join(' ')).not.toContain('abba');
    expect(decisions.some((d) => d.move === 'askFailingInput' || d.move === 'pointAtBug')).toBe(false);
    expect(p.view().checklist.edgeCases).toMatchObject({ by: 'candidate', detail: '"abba" · you raised it while coding' });
  });

  it('a case only the hidden test found is recorded as such, and passing afterwards is not the candidate\'s own catch', () => {
    const p = coded();
    play(p, [said(150, 'tracing'), done(200), failing(201)]);
    expect(p.view().checklist.edgeCases).toMatchObject({ by: 'interviewer', detail: '"abba" · caught by a hidden test' });
    // The failed attempt is not a covered item, and it does not show up as one.
    expect(p.view().checklist.hiddenTests).toBeUndefined();
    play(p, [said(210, 'tracing'), typed(230, 9, 300), done(260), judged(261, {}, 2)]);
    expect(p.view().checklist.hiddenTests).toMatchObject({ by: 'interviewer', detail: 'v2: 13 / 13' });
  });

  it('never repeats a test label or an error that would put "wrong" in the interviewer\'s mouth', () => {
    const p = coded();
    const d = play(p, [said(150, 'tracing'), done(200), failing(201, { ...ABBA, input: '"wrong"' })]).at(-1);
    expect(d?.say).toBe("I don't think it handles every input yet. Can you walk me through a tricky case?");
    const q = coded(begin(COLLABORATIVE));
    const e = play(q, [done(200), judged(201, { allPassed: false, error: 'TypeError: wrong number of arguments' })]).at(-1);
    expect(e?.say).toBe("I don't think this runs as written. Can you check it?");
  });
});

describe('step 4: correct but not optimal', () => {
  function bruteCoded(): Policy {
    const p = begin();
    play(p, [said(60, 'approach', { approach: BRUTE, time: 'O(n^2)', space: 'O(k)' }), said(70, 'startCoding'), typed(100), { kind: 'run', at: 150, ok: true }]);
    return p;
  }

  it('too slow twice: the second push names the wasted work; a third version is not pushed again', () => {
    const p = bruteCoded();
    const first = play(p, [done(200), judged(201, { tooSlow: true })]).at(-1);
    expect(first?.say).toBe("It's correct. With up to 100,000 characters, how long would this take? Can you do better?");
    expect(first?.effects).toEqual([]);
    const second = play(p, [typed(300), { kind: 'run', at: 310, ok: true }, done(320), judged(321, { tooSlow: true }, 2)]).at(-1);
    expect(second).toMatchObject({
      move: 'pushOptimize',
      say: "It's still slow on a large input. You look at the same characters again for every starting point. Can you avoid that?",
    });
    const third = play(p, [typed(400), { kind: 'run', at: 410, ok: true }, done(420), judged(421, { tooSlow: true }, 3)]).at(-1);
    expect(third).toMatchObject({ move: 'silent', effects: ['review'] });
    expect(p.view().checklist.hiddenTests?.detail).toBe('v3: correct, but too slow on a large input');
  });

  it('under the ten-minute checkpoint there is no push: straight on to what is left', () => {
    const p = bruteCoded();
    const d = play(p, [done(2150), judged(2151, { tooSlow: true })]).at(-1);
    expect(d).toMatchObject({ move: 'silent', effects: ['review'] });
    const next = p.dispatch(reviewed(2154, review({ optimal: false, time: 'O(n^2)', approachId: 'brute' })));
    expect(next.move).toBe('followUp');
    expect(next.followUp?.verbalOnly).toBe(true);
  });

  it('a "brute force" label is not believed once the large test runs fast', () => {
    const p = bruteCoded();
    const d = play(p, [done(200), judged(201)]).at(-1);
    expect(d).toMatchObject({ move: 'silent', effects: ['review'] });
  });

  it('the review says not optimal: one push, naming time (with the nudge) or space', () => {
    const problem = problemWith((notes) => {
      notes.approaches.push({
        id: 'sort-first', name: 'sorting first', summary: 'Sort, then scan.', time: 'O(n log n)', space: 'O(n)',
        tier: 'better', keywords: ['sort'], nudge: 'You sort the whole input first. Do you need the order?',
      });
    });
    const sortFirst = { id: 'sort-first', quality: 'better' } as const;
    const slowTime = review({ optimal: false, time: 'O(n log n)', space: 'O(n)', approachId: 'sort-first' });
    const p = begin(initWith({}, {}, problem));
    // Pushed once before coding; they chose to write it anyway. Once it works, the push comes back.
    const before = play(p, [said(60, 'approach', { approach: sortFirst, time: 'O(n log n)', space: 'O(n)' }), said(70, 'startCoding'), typed(100)]);
    expect(before.map((d) => d.move)).toEqual(['pushOptimize', 'goAhead', 'silent']);
    const pushed = play(p, [said(150, 'tracing'), done(200), judged(201), reviewed(204, slowTime)]).at(-1);
    expect(pushed).toMatchObject({ move: 'pushOptimize', say: 'It works. You sort the whole input first. Do you need the order?' });
    expect(p.view()).toMatchObject({ pending: 'optimize', phase: 'discussing' });

    const q = coded();
    const heavy = review({ optimal: false, time: 'O(n)', space: 'O(n^2)', approachId: null });
    const space = play(q, [said(150, 'tracing'), done(200), judged(201), reviewed(204, heavy)]).at(-1);
    // The space claim (O(k)) no longer matches the code, so that is questioned first; then the push.
    expect(space?.move).toBe('challengeComplexity');
    const after = q.dispatch(said(215, 'answer'));
    expect(after).toMatchObject({ move: 'pushOptimize', say: 'It works. How much extra space are you using? Can you do better?' });
  });
});

describe('steps 5 and 6: review, complexity, what comes next', () => {
  it('offline: a null review still leads to the follow-up, with a neutral lead-in', () => {
    const p = coded();
    const d = play(p, [said(150, 'tracing'), done(200), judged(201), reviewed(202, null)]).at(-1);
    expect(d).toMatchObject({ move: 'followUp', say: 'Good.', effects: ['pickFollowUp'] });
  });

  it('does not wait more than eight seconds of ticks for the review, and ignores it when it arrives late', () => {
    const p = coded();
    play(p, [said(150, 'tracing'), done(200), judged(201)]);
    expect(p.dispatch({ kind: 'tick', at: 208 }).move).toBe('silent');
    expect(p.dispatch({ kind: 'tick', at: 209 })).toMatchObject({ move: 'followUp', say: 'Good.' });
    expect(p.dispatch(reviewed(215)).move).toBe('silent');
  });

  it('a claim the review contradicts is questioned; a confirmed answer gets "Right."', () => {
    const p = begin();
    play(p, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)' }), typed(100), said(120, 'complexity', { space: 'O(1)' }), said(150, 'tracing')]);
    const challenged = play(p, [done(200), judged(201), reviewed(204)]).at(-1);
    expect(challenged).toMatchObject({ move: 'challengeComplexity', say: 'Are you sure about the space complexity? Walk me through how you got that.' });
    const fixed = p.dispatch(said(220, 'complexity', { space: 'O(k)' }));
    expect(fixed).toMatchObject({ move: 'followUp', say: 'Right.' });
  });

  it('a complexity stated for the brute force is not held against the sliding window: the time is asked, not challenged', () => {
    const p = begin();
    play(p, [
      said(60, 'approach', { approach: BRUTE, time: 'O(n^2)' }), said(70, 'startCoding'), typed(100),
      { kind: 'run', at: 150, ok: true }, done(200), judged(201, { tooSlow: true }), typed(300), { kind: 'run', at: 350, ok: true },
    ]);
    const decisions = play(p, [
      done(400), judged(401, {}, 2), reviewed(404, review(), 2),
      said(410, 'complexity', { space: 'O(k)' }), said(420, 'complexity', { time: 'O(n)' }),
    ]);
    expect(decisions.map((d) => d.move)).toEqual(['silent', 'askComplexity', 'silent', 'askComplexity', 'followUp']);
    expect(spoken(decisions).slice(0, 2)).toEqual(['Good. And the space complexity?', 'Good. And the time complexity?']);
    expect(p.view().checklist.complexity?.detail).toBe('O(n) time, O(k) space · when asked');
  });

  it('a claim that is better than the code they ended up with stays theirs to defend', () => {
    const p = coded();
    const slower = review({ optimal: false, time: 'O(n^2)', space: 'O(k)', approachId: 'brute' });
    const d = play(p, [said(150, 'tracing'), done(200), judged(201), reviewed(204, slower)]).at(-1);
    expect(d).toMatchObject({ move: 'challengeComplexity', say: 'Are you sure about the time complexity? Walk me through how you got that.' });
    expect(p.view().complexity.time).toBe('O(n)');
  });

  it('a complexity question nobody answers is dropped after a minute instead of hanging the interview', () => {
    const p = begin();
    play(p, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)' }), typed(100), said(150, 'tracing'), done(200), judged(201), reviewed(204)]);
    expect(p.view().pending).toBe('spaceComplexity');
    expect(p.dispatch({ kind: 'tick', at: 260 }).move).toBe('silent');
    expect(p.dispatch({ kind: 'tick', at: 261 })).toMatchObject({ move: 'followUp', say: 'Okay.' });
    expect(p.view().complexity.space).toBeNull();
  });

  it('collaborative: asks once for other cases when some were never raised', () => {
    const p = coded(begin(COLLABORATIVE));
    const asked = play(p, [said(150, 'tracing'), done(200), judged(201), reviewed(204)]).at(-1);
    expect(asked).toMatchObject({ move: 'askOtherCases', say: "Any other cases you'd test?" });
    const d = p.dispatch(said(215, 'edgeCase', { edgeIds: ['empty'] }));
    expect(d.move).toBe('followUp');
    expect(p.view().checklist.edgeCases).toMatchObject({ by: 'interviewer', detail: 'empty string · when asked' });
  });
});

describe('"I\'m done" itself', () => {
  it('before any code exists it is not a submission: said, it is talk; pressed, it gets a word', () => {
    const p = begin();
    expect(p.dispatch(said(30, 'done'))).toMatchObject({ move: 'silent', effects: [], note: null, tag: 'thinking aloud' });
    // The editor is read-only until the interview is live and every edit reaches the policy before
    // the press does, so no edit at all means the starter stub is all there is.
    expect(p.dispatch(done(40))).toMatchObject({ move: 'ack', effects: [], note: null, tag: null });
    p.dispatch(typed(60, 3, 70));
    const pressed = p.dispatch(done(70));
    expect(pressed).toMatchObject({ effects: ['judge'], note: "I'm done · hidden tests ran silently in your browser", tag: null });
  });

  it('starts one judge at a time, and recovers if the result never comes back', () => {
    const p = coded();
    expect(p.dispatch(done(200)).effects).toEqual(['judge']);
    expect(p.dispatch(said(202, 'done')).effects).toEqual([]);
    expect(p.dispatch({ kind: 'tick', at: 290 }).move).toBe('silent');
    expect(p.view().phase).toBe('coding');
    expect(p.dispatch(done(300)).effects).toEqual(['judge']);
  });

  it('never treats code as passing when the summary also reports a crash: no cloud review for it', () => {
    const p = coded();
    const d = play(p, [said(150, 'tracing'), done(200), judged(201, { allPassed: true, error: 'RecursionError: maximum recursion depth exceeded' })]).at(-1);
    expect(d).toMatchObject({ move: 'pointAtBug', effects: [] });
    // A summary without the error field at all is simply one without an error.
    const q = coded();
    const summary = { passed: 13, total: 13, allPassed: true, tooSlow: false, shortestFail: null } as never;
    const ok = play(q, [said(150, 'tracing'), done(200), { kind: 'judged', at: 201, version: 1, result: summary }]).at(-1);
    expect(ok).toMatchObject({ move: 'silent', effects: ['review'] });
  });

  it('ignores results and reviews nobody asked for', () => {
    const p = coded();
    expect(p.dispatch(judged(150))).toMatchObject({ move: 'silent', checks: [] });
    expect(p.dispatch(reviewed(160, review({ approachId: 'brute' })))).toMatchObject({ move: 'silent', checks: [] });
    expect(p.view().approach).toEqual(OPTIMAL);
  });

  it('"…that\'s O(n). I\'m done." is done whichever half the classifier put first', () => {
    const p = coded();
    const d = p.dispatch(said(200, 'complexity', { also: ['done'], time: 'O(n)' }));
    expect(d).toMatchObject({ effects: ['judge'], tag: 'done coding' });
  });
});

describe('the hidden tests could not be run (the runner failed, not the code)', () => {
  it('says nothing about the code, covers nothing, and goes back to coding', () => {
    for (const init of [undefined, COLLABORATIVE]) {
      const p = coded(begin(init));
      p.dispatch(said(150, 'tracing'));
      expect(p.dispatch(done(200)).effects).toEqual(['judge']);
      const d = p.dispatch(unjudged(203));
      expect(d).toMatchObject({ move: 'silent', say: null, effects: [], checks: [], note: null });
      expect(p.view()).toMatchObject({ phase: 'coding', pending: null });
      expect(p.view().checklist.hiddenTests).toBeUndefined();
      // Nothing follows on its own either: no walkthrough request, no review, no follow-up.
      expect(play(p, [{ kind: 'tick', at: 210 }, { kind: 'tick', at: 260 }]).map((x) => x.move)).toEqual(['silent', 'silent']);
    }
  });

  it('a later "I\'m done" judges again, and the version keeps the controller\'s number', () => {
    const p = coded();
    play(p, [said(150, 'tracing'), done(200), unjudged(203)]);
    expect(p.dispatch(said(230, 'done'))).toMatchObject({ effects: ['judge'], tag: 'done coding' });
    const d = p.dispatch(judged(231, {}, 2));
    expect(d).toMatchObject({ move: 'silent', effects: ['review'] });
    // v1 was saved untested, so this is v2, and nobody had to point at a failing input.
    expect(d.checks[0]).toMatchObject({ item: 'hiddenTests', state: { by: 'candidate', detail: 'v2: 13 / 13' } });
    expect(p.dispatch(reviewed(234, review(), 2)).move).toBe('followUp');
  });

  it('pressed with no code at all: back to discussing, where an approach still gets its answer', () => {
    const p = begin();
    play(p, [done(40), unjudged(41)]);
    expect(p.view().phase).toBe('discussing');
    expect(p.dispatch(said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' })).move).toBe('goAhead');
  });

  it('the result of the retry is discussed as usual, and the stuck rule works in between', () => {
    const p = coded();
    play(p, [done(200), unjudged(203)]);
    expect(p.dispatch({ kind: 'tick', at: 293 }).move).toBe('checkIn');
    const asked = play(p, [typed(300, 10, 300), { kind: 'run', at: 310, ok: true }, done(320), failing(321, ABBA, 2)]).at(-1);
    expect(asked).toMatchObject({ move: 'askFailingInput', say: 'Let\'s try one input. What does your code return for "abba"?' });
  });
});

describe('a review is about one version of the code', () => {
  const NOT_OPTIMAL = review({ optimal: false, time: 'O(n^2)', space: 'O(k)', approachId: 'brute', praise: 'It works.' });

  it('a review of the previous version that arrives late is ignored; the one for this version is used', () => {
    const p = coded();
    play(p, [said(150, 'tracing'), done(200), judged(201)]);
    // They keep editing before the review of v1 is back, and submit again.
    play(p, [typed(220, 12, 380), said(240, 'tracing'), done(250)]);
    expect(p.dispatch(judged(251, {}, 2))).toMatchObject({ move: 'silent', effects: ['review'] });
    const stale = p.dispatch(reviewed(252, NOT_OPTIMAL, 1));
    expect(stale).toMatchObject({ move: 'silent', checks: [] });
    expect(p.view()).toMatchObject({ approach: OPTIMAL, phase: 'afterDone' });
    expect(p.dispatch(reviewed(255, review(), 2))).toMatchObject({ move: 'followUp', say: 'Nice.' });
  });

  it('a review that lands between "I\'m done" and the new result is not taken for the new code', () => {
    const p = coded();
    play(p, [said(150, 'tracing'), done(200), judged(201), typed(220, 12, 380), said(240, 'tracing'), done(250)]);
    expect(p.dispatch(reviewed(250.5, NOT_OPTIMAL, 1))).toMatchObject({ move: 'silent', checks: [] });
    expect(p.dispatch(judged(251, {}, 2)).effects).toEqual(['review']);
    // Still waiting for the review of v2: nothing has been said on the strength of the old one.
    expect(p.dispatch({ kind: 'tick', at: 253 }).move).toBe('silent');
    expect(p.dispatch(reviewed(255, review(), 2)).move).toBe('followUp');
  });

  it('a review for a version that was never judged, or with no version, is ignored', () => {
    const p = coded();
    play(p, [said(150, 'tracing'), done(200), judged(201)]);
    for (const version of [0, 2, 7, Number.NaN, undefined as never]) {
      expect(p.dispatch({ kind: 'reviewed', at: 202, version, review: NOT_OPTIMAL })).toMatchObject({ move: 'silent', checks: [] });
    }
    expect(p.dispatch(reviewed(204)).move).toBe('followUp');
  });

  it('the same version number judged twice still gets its review asked for (a controller that miscounts must not hang us)', () => {
    const p = coded();
    play(p, [said(150, 'tracing'), done(200), judged(201), typed(220, 12, 380), said(240, 'tracing'), done(250)]);
    expect(p.dispatch(judged(251, {}, 1)).effects).toEqual(['review']);
    expect(p.dispatch({ kind: 'tick', at: 259 }).move).toBe('followUp');
  });
});
