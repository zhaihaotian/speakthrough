// Wave 12 replay of a real interview (Container With Most Water) on the current build: three defects
// of the model's words that the policy now catches. Every phrase here is short, generic and our own.

import { describe, expect, it } from 'vitest';
import { getProblem } from '@/content';
import type { BrainVerdict, PolicyInit, TurnBrief } from '@/contracts';
import { EVIDENCE_STYLE } from '../fixtures/evidenceCoinChange';
import { HARD_GUARDS, SOFT_GUARDS, endsTooEarly, guardReason, tidyClosing } from './brainGuards';
import { EVIDENCE_CONFIG } from './evidenceDriver';
import { GOAL } from './goals';
import { LATER_HINT_SCORE, TRIED_LINE, givesLaterHint, noteHeard, readLaterHint, stemOf } from './laterHint';
import { asksToOptimize, optimizeAskedTwice, takesUpOptimize } from './optimizeAsks';
import { createState } from './state';
import type { State } from './state';
import { GUARD_WHY } from './unansweredWhy';
import { replying } from './wave7-kit';
import type { Cell } from './wave8-kit';
import { session10 } from './wave10-kit';

const PROBLEM = getProblem('container-with-most-water');
if (!PROBLEM) throw new Error('container-with-most-water is missing from the problem bank');
const INIT: PolicyInit = { problem: PROBLEM, style: EVIDENCE_STYLE, config: EVIDENCE_CONFIG };
const LADDER = PROBLEM.hidden.hints;
const LEAK = 'Start with pointers at both ends and move the shorter one inward.';
const BRUTE = { id: 'brute', quality: 'brute' as const };
const BRUTE_INFO = { approach: BRUTE, time: 'O(n^2)', space: 'O(1)' };

const verdict = (intent: BrainVerdict['intent'], say = 'x'): BrainVerdict => ({
  heard: 'x', kind: 'stuck', also: [], answersPending: false, approach: null, time: null, space: null,
  edgeIds: [], answerValue: null, lineRefs: [], act: 'reply', say, intent, guardNote: null,
});

function brief(patch: Partial<TurnBrief> = {}): TurnBrief {
  return {
    callBrain: true, phase: 'discussing', strictness: 'collaborative', secLeft: null, pending: null, lastLine: null,
    answersPending: false, addressed: true, mustReply: true, maySpeak: true, covered: [], missing: [], nextGoal: null,
    comesNext: '', hint: null, facts: [], fallback: { move: 'ack', say: null }, mandatory: false, failing: null, ...patch,
  };
}
const HINT_3 = { level: 3, rung: LADDER.narrower };

/** The policy state in a phase, the last rung given `hintLevel`, after the candidate said `said`. */
function stateAt(phase: State['phase'], hintLevel: number, said: string[] = []): State {
  const s = createState(INIT);
  s.started = true;
  s.phase = phase;
  s.hintLevel = hintLevel;
  for (const text of said) noteHeard(s, text);
  return s;
}

const CTX = { facts: { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: false }, text: 'how would I find it', encourageBefore: null, recent: [] as string[] };
const say = (words: string, patch: Partial<BrainVerdict> = {}): Cell => () => replying(words, patch);

describe('gives a later hint (HARD): the words say a rung after the allowed one', () => {
  it('is a hard guard with a retry note that names the fix', () => {
    expect(HARD_GUARDS).toContain('gives a later hint');
    expect(GUARD_WHY['gives a later hint']).toMatch(/give only the allowed hint/);
    expect(GUARD_WHY['gives a later hint']).toMatch(/later step/);
  });

  it('stems the forms of a word alike', () => {
    expect(stemOf('pointers')).toBe(stemOf('pointer'));
    expect(stemOf('ends')).toBe(stemOf('end'));
    expect(new Set([stemOf('move'), stemOf('moving'), stemOf('moved'), stemOf('moves')]).size).toBe(1);
    expect(stemOf('towards')).toBe(stemOf('toward'));
  });

  it('refuses the key step said as hint 3, on every attempt', () => {
    const s = stateAt('discussing', 2, ['how do I find the farthest taller line']);
    expect(readLaterHint(s, brief({ hint: HINT_3 }), verdict('hint'), LEAK).score).toBeGreaterThanOrEqual(LATER_HINT_SCORE);
    for (const final of [false, true]) {
      expect(guardReason(s, brief({ hint: HINT_3 }), verdict('hint', LEAK), LEAK, CTX, { hybrid: true, final })).toBe('gives a later hint');
    }
  });

  it('still refuses it when the candidate has used some of its everyday words', () => {
    const s = stateAt('discussing', 2, ['let me start from the end of the list']);
    expect(givesLaterHint(s, brief({ hint: HINT_3 }), verdict('hint'), LEAK)).toBe(true);
  });

  it('allows words the candidate already said, or the notes of the approach they stated', () => {
    const own = stateAt('discussing', 2, ['maybe I start with pointers at both ends']);
    expect(givesLaterHint(own, brief({ hint: HINT_3 }), verdict('hint'), LEAK)).toBe(false);
    const theirs = stateAt('coding', 2);
    theirs.approach = { id: 'two-pointers', quality: 'optimal' };
    noteHeard(theirs, 'okay let me write it');
    expect(givesLaterHint(theirs, brief(), verdict('answerCode'), LEAK)).toBe(false);
  });

  it('lets the allowed rung through, in its own words or in others', () => {
    const s = stateAt('discussing', 2);
    const b = brief({ hint: HINT_3 });
    for (const words of [
      LADDER.narrower,
      'Say you shift one line inward: the width drops by one regardless. Does it matter whether you move the taller line or the shorter one?',
      'If you bring one side in by a step, the width shrinks either way. Should you move the taller or the shorter?',
    ]) expect(givesLaterHint(s, b, verdict('hint'), words), words).toBe(false);
    // Rung 2 in other words, while rung 2 is the one allowed.
    const at2 = stateAt('discussing', 1);
    expect(givesLaterHint(at2, brief({ hint: { level: 2, rung: LADDER.leading } }), verdict('hint'),
      'Start from the widest container, the first and last lines. What must a narrower one have to hold more water?')).toBe(false);
  });

  it('lets ordinary replies through when no hint is involved', () => {
    const s = stateAt('discussing', 0, ['I would check every pair of lines with two loops']);
    for (const words of [
      'That works. Can you do better than O(n^2)?', 'Walk me through it from start to end.', 'What would you compare first?',
      'Where do your loops start and end?', 'What happens when both lines have the same height?', 'Okay, take your time.',
    ]) expect(givesLaterHint(s, brief(), verdict('probe'), words), words).toBe(false);
  });

  it('also refuses a later rung in a reply that is not a hint, while discussing or coding; never in a follow-up', () => {
    const words = 'Keep a pointer at each end and move the shorter one in.';
    expect(givesLaterHint(stateAt('coding', 0), brief(), verdict('answerCode'), words)).toBe(true);
    expect(givesLaterHint(stateAt('discussing', 0), brief(), verdict('answer'), words)).toBe(true);
    expect(givesLaterHint(stateAt('followUp', 0), brief(), verdict('answer'), words)).toBe(false);
    expect(givesLaterHint(stateAt('afterDone', 0), brief(), verdict('confirm'), words)).toBe(false);
  });

  it('end to end: refused once with the note, and the final attempt says the allowed rung in the notes\' words', () => {
    const c = session10({ hybrid: true, init: INIT });
    c.say({ text: 'I would check every pair of lines with two nested loops, that is O of n squared time and constant space', cat: 'approach',
      info: BRUTE_INFO, cells: [say('That works. Can you do better?', { intent: 'probe', kind: 'approach', approach: BRUTE, time: 'O(n^2)', space: 'O(1)' })] });
    const two = c.say({ text: 'I am stuck, I do not know how to make it faster', cat: 'stuck',
      cells: [say('Compare any narrower container with the widest one. What must it have to hold more water?', { intent: 'hint', kind: 'stuck' })] });
    expect(two.d.hintLevel).toBe(2);
    const leak = say(LEAK, { intent: 'hint', kind: 'stuck' });
    const r = c.say({ text: 'hmm so how would I find the farthest taller line', cat: 'stuck', final: true, cells: [leak, leak] });
    expect(r.attempts[0]?.brief.hint?.level).toBe(3);
    expect(r.attempts[0]?.d.unanswered).toBe(true);
    expect(r.attempts[0]?.d.unansweredWhy).toBe(GUARD_WHY['gives a later hint']);
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d).toMatchObject({ say: LADDER.narrower, move: 'hint', hintLevel: 3, words: 'brain' });
    expect(c.state().hintLevel).toBe(3);
  });

  it('end to end: with no hint allowed, the final attempt asks what they have tried', () => {
    const c = session10({ hybrid: true, init: INIT });
    c.say({ text: 'I would check every pair of lines with two nested loops, that is O of n squared time and constant space', cat: 'approach',
      info: BRUTE_INFO, cells: [say('That works. Can you do better?', { intent: 'probe', kind: 'approach', approach: BRUTE, time: 'O(n^2)', space: 'O(1)' })] });
    const leak = say('Put a pointer at each end and move the shorter one inward.', { intent: 'answer', kind: 'question' });
    const r = c.say({ text: 'is it okay if the heights are not sorted?', cat: 'question', gap: 1.2, final: true, cells: [leak, leak] });
    expect(r.attempts[0]?.d.unansweredWhy).toBe(GUARD_WHY['gives a later hint']);
    expect(r.d).toMatchObject({ say: TRIED_LINE, words: 'brain' });
  });
});

describe('optimize asked twice (SOFT): a third "can it be faster?" while they go on', () => {
  const asks = ['Can we do better than that?', 'Could it run faster than O(n^2)?', 'How would you optimize this?', 'Can you improve the time complexity?',
    'Is there a more efficient way?', 'Can you avoid checking every pair?'];

  it('is a soft guard with a retry note that says to let them go on', () => {
    expect(SOFT_GUARDS).toContain('optimize asked twice');
    expect(GUARD_WHY['optimize asked twice']).toMatch(/already asked twice/);
    expect(GUARD_WHY['optimize asked twice']).toMatch(/let them/);
  });

  it('reads an optimise ask only in a question', () => {
    for (const words of asks) expect(asksToOptimize(`Okay. ${words}`), words).toBe(true);
    for (const words of ['What is the time complexity?', 'Walk me through your loops?', 'That works, it could be faster.', 'Okay, go ahead.']) {
      expect(asksToOptimize(words), words).toBe(false);
    }
  });

  it('knows when the candidate takes it up', () => {
    expect(takesUpOptimize('is there a faster way to do this')).toBe(true);
    expect(takesUpOptimize('maybe I could sort the heights first')).toBe(true);
    expect(takesUpOptimize('so the inner loop starts at i plus one and I keep the max')).toBe(false);
    expect(takesUpOptimize('that is O of n squared time')).toBe(false);
  });

  it('refuses only after two asks on the same approach, and not when they take it up', () => {
    const s = stateAt('coding', 0);
    s.approach = { ...BRUTE };
    const text = 'so the inner loop starts at i plus one';
    s.pushedFor = ['brute'];
    expect(optimizeAskedTwice(s, asks[1] as string, text)).toBe(false);
    s.pushedFor = ['brute', 'brute'];
    expect(optimizeAskedTwice(s, asks[1] as string, text)).toBe(true);
    expect(optimizeAskedTwice(s, 'Okay, keep going.', text)).toBe(false);
    expect(optimizeAskedTwice(s, asks[1] as string, 'is there a faster way')).toBe(false);
    // A new approach starts the count again.
    s.approach = { id: 'sort-by-height', quality: 'better' };
    expect(optimizeAskedTwice(s, asks[1] as string, text)).toBe(false);
    // Soft: kept on the final attempt by the guard classes (the final attempt drops the question instead).
    s.approach = { ...BRUTE };
    expect(guardReason(s, brief({ phase: 'coding' }), verdict('probe', asks[1]), asks[1] as string, { ...CTX, text }, { hybrid: true })).toBe('optimize asked twice');
    expect(guardReason(s, brief({ phase: 'coding' }), verdict('probe', asks[1]), asks[1] as string, { ...CTX, text }, { hybrid: true, final: true })).toBeNull();
  });

  /** They stated the brute force, then went on with it for four turns while the model kept asking. */
  function pushing(final: boolean, third: Cell) {
    const c = session10({ hybrid: true, init: INIT });
    const turn = (text: string, cell: Cell, fin = false) => c.say({ text, cat: 'approach', info: { approach: BRUTE }, final: fin, cells: fin ? [cell, cell] : [cell] });
    const first = c.say({ text: 'I would check every pair of lines with two nested loops, that is O of n squared time and constant space', cat: 'approach',
      info: BRUTE_INFO, cells: [say(asks[0] as string, { intent: 'probe', kind: 'approach', approach: BRUTE, time: 'O(n^2)', space: 'O(1)' })] });
    const second = turn('so for each i and each j after it the area is the smaller height times the distance', say(asks[1] as string, { intent: 'probe', kind: 'approach', approach: BRUTE }));
    const third_ = turn('and I keep the best one in a variable and return it', third, final);
    return { c, first, second, third: third_ };
  }

  it('end to end: the first two asks are spoken, the third is refused once, and the brief stops pushing', () => {
    const { c, first, second, third } = pushing(false, say(asks[2] as string, { intent: 'probe', kind: 'approach', approach: BRUTE }));
    expect(first.d.say).toBe(asks[0]);
    expect(first.brief.nextGoal).toBe(GOAL.pushOptimize);
    expect(second.d.say).toBe(asks[1]);
    // The fallback's push no longer comes back each turn (the model's asks count as pushes).
    expect(second.brief.nextGoal).not.toBe(GOAL.pushOptimize);
    expect(second.brief.fallback.move).not.toBe('pushOptimize');
    expect(third.d.unanswered).toBe(true);
    expect(third.d.unansweredWhy).toBe(GUARD_WHY['optimize asked twice']);
    expect(third.brief.nextGoal).not.toBe(GOAL.pushOptimize);
    expect(c.state().pushesBeforeCoding).toBe(2);
  });

  it('end to end, the final attempt: the optimise question is dropped and the rest kept', () => {
    const kept = pushing(true, say(`That makes sense. ${asks[3] as string}`, { intent: 'confirm', kind: 'approach', approach: BRUTE }));
    expect(kept.third.attempts[0]?.d.unansweredWhy).toBe(GUARD_WHY['optimize asked twice']);
    expect(kept.third.d).toMatchObject({ say: 'That makes sense.', words: 'brain' });
    expect(kept.c.state().pending).not.toBe('optimize');
    const alone = pushing(true, say(asks[3] as string, { intent: 'probe', kind: 'approach', approach: BRUTE }));
    expect(alone.third.d.unanswered).toBeUndefined();
    expect(alone.third.d.say).toBe('Sure, go ahead.');
  });

  it('end to end: a candidate who takes it up may be asked again', () => {
    const { c } = pushing(false, say('Okay, keep going.', { intent: 'ack', kind: 'approach', approach: BRUTE }));
    const r = c.say({ text: 'hmm is there a faster way than checking every pair', cat: 'thinking',
      cells: [say('Good question. Can you avoid checking every pair?', { intent: 'probe', kind: 'thinking' })] });
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d.say).toBe('Good question. Can you avoid checking every pair?');
  });
});

describe('their questions asked before the wrap-up, in new words', () => {
  const at = (phase: State['phase']): State => ({ phase } as State);
  const late = ['Do you have any questions about anything we covered today?', 'Do you have any further questions about our discussion today?',
    'Any other questions before we wrap up?', 'Do you have any further questions?'];

  it('ends the interview too early after the code passed, whatever the intent', () => {
    for (const phase of ['afterDone', 'followUp'] as const) {
      for (const words of late) expect(endsTooEarly(at(phase), verdict('probe'), words), `${phase}: ${words}`).toBe(true);
    }
  });

  it('is a real question before the code passed, and about the follow-up itself', () => {
    for (const phase of ['discussing', 'coding'] as const) {
      expect(endsTooEarly(at(phase), verdict('probe'), 'Any questions about the problem before you start?')).toBe(false);
      expect(endsTooEarly(at(phase), verdict('probe'), 'Do you have any questions so far?')).toBe(false);
    }
    expect(endsTooEarly(at('followUp'), verdict('probe'), 'Any questions about this follow-up before you answer?')).toBe(false);
    expect(endsTooEarly(at('wrapUp'), verdict('probe'), late[0] as string)).toBe(false);
  });

  it('tidyClosing drops the sentence and keeps the verdict (intent close becomes ack)', () => {
    const words = (intent: BrainVerdict['intent'], say: string): BrainVerdict => ({ ...verdict(intent), say });
    for (const phase of ['afterDone', 'followUp'] as const) {
      expect(tidyClosing(at(phase), words('close', `That handles the distance. ${late[0] as string}`))).toMatchObject({ say: 'That handles the distance.', intent: 'ack' });
      expect(tidyClosing(at(phase), words('close', late[1] as string))).toMatchObject({ say: 'Okay.', intent: 'ack' });
    }
    const real = words('probe', 'Any questions about the problem before you start?');
    expect(tidyClosing(at('discussing'), real)).toEqual(real);
  });

  it('the words left after the cut pass the guard', () => {
    const s = stateAt('followUp', 0);
    const out = tidyClosing(s, verdict('close', 'Right, that works. Do you have any further questions about our discussion today?'));
    expect(out).toMatchObject({ say: 'Right, that works.', intent: 'ack' });
    expect(endsTooEarly(s, out, out.say as string)).toBe(false);
  });
});
