// What counts as a reply. Two things the first real run showed: an utterance reaches the policy
// seconds after it was said (it waits for the classifier and for the interviewer's own line), and
// the on-device classifier mislabels about a quarter of what it hears. Neither may make the
// interviewer answer the wrong thing, burn a hint, or sit in silence.

import { describe, expect, it } from 'vitest';
import type { Policy, PolicyEvent } from '@/contracts';
import {
  BRUTE, OPTIMAL, begin, failing, heard, initWith, judged, play, reviewed, said, typed,
} from './testkit';
import { PARK_COMPLEXITY } from './talkLines';

const tick = (at: number): PolicyEvent => ({ kind: 'tick', at });
const done = (at: number): PolicyEvent => ({ kind: 'doneButton', at });
const LONG = 'I would keep a count for each character instead of the last index and move the left edge while any count is above two';

/** Optimal approach agreed with the time complexity only, code written, traced, all tests pass at t = 201. */
function askedForSpace(p: Policy = begin()): Policy {
  play(p, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)' }), typed(100), said(150, 'tracing'), done(200), judged(201), reviewed(204)]);
  expect(p.view().pending).toBe('spaceComplexity');
  return p;
}

/** Through to the first follow-up, asked at t = 105 and waiting for the answer. */
function atFollowUp(p: Policy = begin()): Policy {
  play(p, [
    said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20), said(90, 'tracing'),
    done(100), judged(101), reviewed(104), { kind: 'followUpAsked', at: 105, index: 0 },
  ]);
  return p;
}

describe('heardAt decides what an utterance replies to, not the time it arrives', () => {
  it('a sentence finished before the complexity question is not its answer, however late it is dispatched', () => {
    const p = begin();
    p.dispatch(heard(10, 11.5, 'approach', { approach: OPTIMAL }));
    expect(p.view().pending).toBe('complexity');
    // They kept talking; this one was heard before the question was even decided and arrives after
    // the interviewer has finished asking it.
    expect(p.dispatch(heard(11, 17, 'answer')).move).toBe('silent');
    expect(p.view().pending).toBe('complexity');
    // The real reply. It states no complexity, so the gate opens without agreeing (lead decision 4,
    // fix wave: no "Sounds good. Go ahead" for a complexity nobody stated).
    expect(p.dispatch(heard(21, 22.5, 'answer'))).toMatchObject({ move: 'ack', say: PARK_COMPLEXITY });
    expect(p.view().pending).toBeNull();
  });

  it('a complexity they stated before the question could be heard is their own: "you said it"', () => {
    const p = begin();
    p.dispatch(heard(10, 11.5, 'approach', { approach: OPTIMAL }));
    const d = p.dispatch(heard(11, 17, 'complexity', { time: 'O(n)', space: 'O(k)' }));
    // It still settles the question, whenever it was said.
    expect(d.move).toBe('goAhead');
    expect(p.view().checklist.complexity).toMatchObject({ by: 'candidate', detail: 'O(n) time, O(k) space · you said it' });

    // Said after the question: only when asked.
    const q = begin();
    q.dispatch(heard(10, 11.5, 'approach', { approach: OPTIMAL }));
    q.dispatch(heard(16, 17, 'complexity', { time: 'O(n)', space: 'O(k)' }));
    expect(q.view().checklist.complexity).toMatchObject({ by: 'interviewer', detail: 'O(n) time, O(k) space · when asked' });
  });

  it('what they were saying when the check-in came does not earn a hint', () => {
    const p = begin();
    play(p, [said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20)]);
    expect(p.dispatch(tick(110)).move).toBe('checkIn');
    // Heard two seconds before the check-in was decided; it was waiting behind the tick.
    const d = p.dispatch(heard(108, 113, 'thinking'));
    expect(d).toMatchObject({ move: 'silent', hintLevel: null });
    expect(p.view().checklist.hintsUsed).toBe(0);
  });

  it('the tail of "I\'m done" does not decline the walkthrough; neither does a second click', () => {
    const spoken = begin();
    play(spoken, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), said(200, 'done')]);
    expect(spoken.dispatch(failing(203)).move).toBe('askWalkthrough');
    // "…yeah, I think that's it, done." was said while the tests ran.
    expect(spoken.dispatch(heard(202, 207, 'done'))).toMatchObject({ move: 'silent', effects: [] });
    expect(spoken.view().pending).toBe('walkthrough');
    // Said after hearing the request, it does decline it.
    expect(spoken.dispatch(heard(212, 213, 'done')).move).toBe('askFailingInput');

    const clicked = begin();
    play(clicked, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), done(200), failing(200.1)]);
    expect(clicked.dispatch(done(200.3))).toMatchObject({ move: 'silent', effects: [] });
    expect(clicked.view().pending).toBe('walkthrough');
  });

  it('"I\'m done. Yeah, done." is one submission: the hidden tests are not run twice', () => {
    const p = begin();
    play(p, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), { kind: 'run', at: 150, ok: true }]);
    expect(p.dispatch(heard(200, 200.3, 'done')).effects).toEqual(['judge']);
    expect(p.dispatch(failing(200.4)).move).toBe('askFailingInput');
    // Said right after the first sentence; it reaches the policy once the interviewer has asked about "abba".
    const tail = p.dispatch(heard(201.8, 206, 'done'));
    expect(tail).toMatchObject({ move: 'silent', effects: [], note: null });
    expect(p.view()).toMatchObject({ phase: 'coding', pending: 'failingInput' });
    // Said while a slow judge was still running: also the same submission.
    const q = begin();
    play(q, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), { kind: 'run', at: 150, ok: true }]);
    play(q, [heard(200, 200.3, 'done'), failing(212)]);
    expect(q.dispatch(heard(207, 217, 'done')).effects).toEqual([]);
    // A new "I'm done" after hearing the question does judge again, edit or no edit.
    expect(q.dispatch(heard(240, 241, 'done')).effects).toEqual(['judge']);
  });

  it('an approach described before "walk me through your approach" was heard is unprompted, and settles it', () => {
    const p = begin();
    // They start typing; the strict interviewer asks for the approach first.
    expect(p.dispatch(typed(30)).move).toBe('askApproachFirst');
    // They were already explaining it while they typed.
    const d = p.dispatch(heard(29, 33, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }));
    expect(d.checks.find((c) => c.item === 'approach')?.state).toMatchObject({
      by: 'candidate', detail: 'sliding window with last-seen indexes · you went straight to it',
    });
    // Nothing is left waiting for an approach that has been given.
    expect(p.view().pending).toBeNull();
  });

  it('in the wrap-up, words said before the question arrive late and do not end the interview', () => {
    const p = begin();
    play(p, [said(10, 'thinking'), { kind: 'endPressed', at: 300 }, said(320, 'answer')]);
    expect(p.view().pending).toBe('questions');
    // The rest of the self-assessment, heard right after its first sentence, dispatched much later.
    expect(p.dispatch(heard(322, 335, 'answer'))).toMatchObject({ move: 'silent', effects: [] });
    expect(p.view().ended).toBe(false);
    expect(p.dispatch(heard(340, 341, 'smallTalk')).effects).toEqual(['finish']);
  });

  it('time never runs backwards because of an old heardAt', () => {
    const p = begin();
    play(p, [said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20), heard(5, 100, 'thinking')]);
    // Activity counts from when the utterance arrived: no check-in ninety seconds after t = 5.
    expect(p.dispatch(tick(120)).move).toBe('silent');
    expect(p.dispatch(tick(190)).move).toBe('checkIn');
  });
});

describe('a mislabelled reply still answers the question', () => {
  it.each([
    ['unsure', said(215, 'unsure', { space: 'O(k)' })],
    ['an approach', said(215, 'approach', { approach: OPTIMAL, space: 'O(k)' })],
    ['an approach nobody could follow', said(215, 'approach', { approach: { id: null, quality: 'unclear' }, space: 'O(k)' })],
    ['"…and I\'m done"', said(215, 'done', { space: 'O(k)' })],
    ['thinking aloud', said(215, 'thinking', { space: 'O(k)' })],
  ])('the space complexity, taken as %s, settles "And the space complexity?" at once', (_name, event) => {
    const p = askedForSpace();
    const d = p.dispatch(event);
    expect(d).toMatchObject({ move: 'followUp', askChip: false, effects: ['pickFollowUp'] });
    expect(p.view()).toMatchObject({ pending: null, complexity: { time: 'O(n)', space: 'O(k)' } });
  });

  it('before coding, a complexity taken as unsure or as an unclear approach releases the go-ahead, not a walkthrough request', () => {
    for (const reply of [
      said(70, 'unsure', { time: 'O(n)', space: 'O(k)' }),
      said(70, 'approach', { approach: { id: null, quality: 'unclear' }, time: 'O(n)', space: 'O(k)' }),
    ]) {
      const p = begin();
      expect(p.dispatch(said(60, 'approach', { approach: OPTIMAL })).move).toBe('askComplexity');
      expect(p.dispatch(reply)).toMatchObject({ move: 'goAhead', say: 'Sounds good. Go ahead and code it.', askChip: false });
    }
  });

  it('an unsure line with no complexity in it still only gets the chip', () => {
    const p = askedForSpace();
    expect(p.dispatch(said(215, 'unsure'))).toMatchObject({ move: 'silent', askChip: true });
    expect(p.view().pending).toBe('spaceComplexity');
  });

  it('a question is still answered as a question, even when it names a complexity', () => {
    const p = askedForSpace();
    expect(p.dispatch(said(215, 'question', { space: 'O(k)' }))).toMatchObject({ move: 'answer', effects: ['answerQuestion'] });
    expect(p.view().pending).toBe('spaceComplexity');
  });
});

describe('a follow-up answer the classifier took for thinking aloud', () => {
  it('counts as discussed once they have said a good deal and stopped, instead of three minutes of silence', () => {
    const p = atFollowUp();
    expect(p.dispatch(said(130, 'thinking', { text: LONG })).move).toBe('silent');
    expect(p.view().pending).toBe('followUp');
    expect(p.dispatch(tick(149)).move).toBe('silent');
    const d = p.dispatch(tick(150));
    expect(d).toMatchObject({ move: 'ackFollowUp', say: "Good. That's enough, you don't have to code it." });
    expect(d.checks.map((c) => c.item)).toEqual(['followUp']);
    expect(p.dispatch(tick(154)).move).toBe('followUp');
  });

  it('several short sentences add up; "hmm, let me think" alone does not', () => {
    const p = atFollowUp();
    play(p, [
      said(120, 'thinking', { text: 'Hmm, let me think.' }),
      said(126, 'thinking', { text: 'So each character can show up twice now.' }),
      said(133, 'unsure', { text: 'Maybe I keep a count per character instead of an index?' }),
    ]);
    expect(p.dispatch(tick(152)).move).toBe('silent');
    expect(p.dispatch(tick(153)).move).toBe('ackFollowUp');

    const quiet = atFollowUp();
    quiet.dispatch(said(120, 'thinking', { text: 'Hmm, let me think.' }));
    expect(play(quiet, [tick(140), tick(200), tick(299)]).map((d) => d.move)).toEqual(['silent', 'silent', 'silent']);
    // Nothing more for three minutes: left uncovered, as before.
    expect(quiet.dispatch(tick(300))).toMatchObject({ move: 'ack', say: "That's fine. Let's leave that one there." });
    expect(quiet.view().checklist.followUp).toBeUndefined();
  });

  it('still talking, or typing, is not silence', () => {
    const p = atFollowUp();
    play(p, [said(130, 'thinking', { text: LONG }), typed(145, 12, 400)]);
    expect(p.dispatch(tick(160)).move).toBe('silent');
    expect(p.dispatch(tick(165)).move).toBe('ackFollowUp');
  });

  it('what was said about the first follow-up does not count for the second', () => {
    const p = atFollowUp();
    play(p, [said(130, 'thinking', { text: LONG }), tick(150), tick(154), { kind: 'followUpAsked', at: 156, index: 1 }]);
    expect(p.view().pending).toBe('followUp');
    expect(p.dispatch(tick(200)).move).toBe('silent');
  });
});

describe('the "I\'m done" button while a follow-up is waiting', () => {
  it('is their answer: it must not be a button that does nothing', () => {
    const p = atFollowUp();
    const d = p.dispatch(done(150));
    expect(d).toMatchObject({ move: 'ackFollowUp', effects: [], note: null });
    expect(d.checks.map((c) => c.item)).toEqual(['followUp']);
  });

  it('does nothing before the question has been asked, and never re-runs the hidden tests', () => {
    const p = begin();
    play(p, [
      said(10, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(20), said(90, 'tracing'),
      done(100), judged(101), reviewed(104),
    ]);
    expect(p.view()).toMatchObject({ phase: 'followUp', pending: null });
    expect(p.dispatch(done(104.5))).toMatchObject({ move: 'silent', effects: [] });
  });
});

describe('small things a pending question must not get wrong', () => {
  it('repeating the same complexity after "are you sure?" settles the debt: a later refinement is their own', () => {
    const p = begin();
    play(p, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(1)' })]);
    expect(p.view().pending).toBe('confirmComplexity');
    // They insist on O(1) space, then get the go-ahead.
    expect(p.dispatch(said(70, 'complexity', { space: 'O(1)' })).move).toBe('goAhead');
    // Minutes later, while coding, they correct themselves unprompted.
    play(p, [typed(100), said(300, 'complexity', { space: 'O(k)' })]);
    expect(p.view().checklist.complexity?.detail).toBe('O(n) time, O(k) space · you said it');
  });

  it('a brute-force push waits for the complexity when both arrive out of order', () => {
    const p = begin();
    expect(p.dispatch(heard(10, 11.5, 'approach', { approach: BRUTE })).move).toBe('askComplexity');
    // Heard before the question, dispatched after: it names the complexity, so the push follows.
    expect(p.dispatch(heard(11, 16, 'thinking', { time: 'O(n^2)' }))).toMatchObject({ move: 'pushOptimize', say: 'That works. Can you do better?' });
    expect(p.view().checklist.complexity?.by).toBe('candidate');
  });

  it('collaborative: a case raised before "any other cases?" was heard is the candidate\'s own', () => {
    const p = begin(initWith({ strictness: 'collaborative' }));
    play(p, [said(60, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }), typed(100), said(150, 'tracing'), done(200), judged(201)]);
    expect(p.dispatch(reviewed(204)).move).toBe('askOtherCases');
    p.dispatch(heard(203, 208, 'edgeCase', { edgeIds: ['empty'] }));
    expect(p.view().checklist.edgeCases).toMatchObject({ by: 'candidate', detail: 'empty string · you raised it while coding' });
  });
});
