// Wave 10c (the second device run): `brief.nextGoal` carries what layer 1 decided for THIS turn,
// as an instruction without the line's words, and the leave-the-follow-up decision is accepted in
// the model's words and refused when they ask a new question or give a hint. Phrases are generic.

import { describe, expect, it } from 'vitest';
import type { Decision, InterviewerMove } from '@/contracts';
import { leaveFollowUpLine } from '../lines';
import { evidenceInit } from './evidenceDriver';
import { GOAL, goalForDecision } from './goals';
import { createState } from './state';
import { emptyDecision } from './turn';
import { replying, silent } from './wave7-kit';
import type { Cell } from './wave8-kit';
import { DP_INFO } from './wave9-kit';
import { coded10, inFollowUp10, session10 } from './wave10-kit';

const DONT_KNOW = { text: 'Hmm, I do not know this one.', cat: 'stuck', gap: 1.2 } as const;
const FULL_ANSWER = 'I would keep a table of the number of ways for each amount and add the ways from smaller amounts';

describe('nextGoal says layer 1\'s decision for this turn', () => {
  it('leaving a follow-up they cannot answer', () => {
    const c = inFollowUp10(false);
    const r = c.say(DONT_KNOW);
    expect(r.brief.fallback.say).toBe(leaveFollowUpLine());
    // Wave 12, P4: the goal's wording changed (only when they say they cannot answer).
    expect(r.brief.nextGoal).toBe(GOAL.leaveFollowUp);
    expect(r.brief.nextGoal).toMatch(/cannot answer/);
  });

  it('closing a follow-up that was answered', () => {
    const c = inFollowUp10(false);
    const r = c.say({ text: FULL_ANSWER, cat: 'answer' });
    // Wave 12, P4: the goal is honest now (say whether the idea works, name a missing key point).
    expect(r.brief.nextGoal).toBe(GOAL.closeFollowUp);
    expect(r.brief.nextGoal).toMatch(/whether their idea works/);
  });

  it('a hint request with the hint in the brief', () => {
    const c = inFollowUp10(false);
    const r = c.say({ text: 'okay, give me a hint', cat: 'answer', gap: 1.2 });
    expect(r.brief.hint).not.toBeNull();
    expect(r.brief.nextGoal).toBe('Give the allowed hint in your own words.');
  });

  it.each([
    ['a partial idea', { text: 'maybe the table changes', cat: 'answer' }],
    ['a question about it', { text: 'do I need to handle an amount of zero here', cat: 'question', gap: 1.2 }],
  ] as const)('a follow-up still being discussed: %s', (_name, turn) => {
    const c = inFollowUp10(false);
    const r = c.say(turn);
    expect(r.brief.nextGoal).toBe(GOAL.discussFollowUp);
  });

  it('ask for the complexity after the plan; go ahead and code after the complexity', () => {
    const c = session10({ hybrid: false });
    const plan = c.say({ text: 'I would use dynamic programming with a table of the fewest coins for each amount', cat: 'approach', info: DP_INFO });
    expect(plan.brief.nextGoal).toBe(GOAL.complexity);
    const cx = c.say({ text: 'the time is O of amount times coins and the space is O of amount', cat: 'complexity', info: { time: 'O(n*k)', space: 'O(n)' } });
    expect(cx.brief.fallback.move).toBe('goAhead');
    expect(cx.brief.nextGoal).toBe(GOAL.goAhead);
  });

  it('a flow question, and "what do you mean"', () => {
    const c = coded10(false);
    expect(c.say({ text: 'is there another problem?', cat: 'question', gap: 1.2 }).brief.nextGoal).toBe(GOAL.flow);
    c.wait(c.now() + 3);
    const r = c.say({ text: 'what do you mean', cat: 'clarifyLast', gap: 1.2 });
    expect(r.brief.fallback.move).toBe('rephraseLast');
    expect(r.brief.nextGoal).toBe(GOAL.meaning);
  });

  it('the self-assessment answered: ask for their questions', () => {
    const c = inFollowUp10(false);
    for (let k = 0; k < 2 && c.p.view().phase === 'followUp'; k += 1) {
      c.say(DONT_KNOW);
      c.wait(c.now() + 6);
      if (c.p.view().phase === 'followUp' && c.p.view().pending === null) c.askFollowUp(1);
    }
    expect(c.p.view().pending).toBe('selfAssess');
    const r = c.say({ text: 'I think it went fine overall', cat: 'answer' });
    expect(r.brief.fallback.move).toBe('wrapUp');
    expect(r.brief.nextGoal).toBe(GOAL.wrapUp);
  });

  it('every move layer 1 makes on a turn has its own goal (unit), each at most 32 words (the checkFollowUp goal has 31) and with no numbers', () => {
    const s = createState(evidenceInit());
    const moves: InterviewerMove[] = [
      'answer', 'restate', 'askApproachFirst', 'askComplexity', 'challengeComplexity', 'pushOptimize', 'askWalkthrough',
      'goAhead', 'checkIn', 'hint', 'scopeCut', 'askFailingInput', 'pointAtBug', 'askOtherCases', 'followUp', 'ackFollowUp',
      'timeWarning', 'timeAnswer', 'repeat', 'ack', 'selfAssess', 'wrapUp', 'react', 'answerCode', 'probe', 'encourage', 'rephraseLast',
    ];
    for (const move of moves) {
      const out: Decision = { ...emptyDecision(), move, say: move === 'repeat' ? null : 'Some line.' };
      const goal = goalForDecision(out, s, s, 'some words');
      expect(goal, move).not.toBeNull();
    }
    for (const [name, goal] of Object.entries(GOAL)) {
      expect(goal.split(/\s+/).length, name).toBeLessThanOrEqual(32);
      expect(goal, name).not.toMatch(/\d/);
    }
    expect(goalForDecision({ ...emptyDecision(), move: 'askWalkthrough', say: 'x?' }, s, s, '')).toBe(GOAL.walkthrough);
    expect(goalForDecision({ ...emptyDecision(), move: 'askOtherCases', say: 'x?' }, s, s, '')).toBe(GOAL.otherCases);
    expect(goalForDecision({ ...emptyDecision(), move: 'selfAssess', say: 'x?' }, s, s, '')).toBe(GOAL.selfAssess);
  });

  it('guard: layer 1 silent (thinking aloud while coding) keeps the phase goal', () => {
    const c = coded10(false);
    const r = c.say({ text: 'okay so now I need a loop over the coins here', cat: 'thinking' });
    expect(r.brief.fallback.move).toBe('silent');
    expect(r.brief.nextGoal).toBe('Let them code; answer what they ask.');
  });
});

describe('the leave decision in the model\'s words (hybrid)', () => {
  const words = (say: string, intent: 'ack' | 'encourage' | 'hint'): Cell => () => replying(say, { kind: 'stuck', intent, answersPending: false });

  it.each(['ack', 'encourage'] as const)('a reassurance with intent %s and no question is accepted; the follow-up is left as layer 1 leaves it', (intent) => {
    const model = inFollowUp10(false);
    const own = inFollowUp10(false);
    const r = model.say({ ...DONT_KNOW, hybrid: true, cells: [words("No worries, that one is tricky. Let's leave it there.", intent)] });
    own.say(DONT_KNOW);
    expect(r.d.words).toBe('brain');
    expect(model.p.view().pending).toBeNull();
    expect(model.p.view().checklist.followUp).toBeUndefined();
    expect(model.p.view().pending).toEqual(own.p.view().pending);
    expect(model.p.view().checklist).toEqual(own.p.view().checklist);
    // The next step after the usual wait, as after layer 1's own line.
    const at = model.now();
    model.wait(at + 8);
    own.wait(own.now() + 8);
    const next = model.since(at).map((l) => l.move);
    expect(next.some((m) => m === 'followUp' || m === 'selfAssess')).toBe(true);
  });

  // Wave 12: the test "a reply that asks a new question there is refused" was deleted: the guard
  // 'asks a new question where none is wanted' is dropped in hybrid (P2); wave12.test.ts covers the
  // follow-up kept open by the model's question (P4).

  it('wave 12, P3: a reply that gives a hint there: the hint is granted, the next attempt says it as the follow-up\'s hint', () => {
    const c = inFollowUp10(false);
    const hint = words('Think about adding up the ways for each amount.', 'hint');
    const r = c.say({ ...DONT_KNOW, hybrid: true, cells: [hint, hint] });
    expect(r.attempts[0]?.d.unanswered).toBe(true);
    expect(r.attempts[0]?.d.unansweredWhy).toMatch(/a hint is allowed now/);
    expect(r.attempts[1]?.brief.hint?.level).toBe(1);
    expect(r.d.words).toBe('brain');
    expect(r.d.move).toBe('hint');
    expect(c.p.view().pending).toBe('followUp');
  });
});

describe('lead decision (wave 10c): an answer to the interviewer\'s own open question stays owed', () => {
  const SILENT_THINKING: Cell = () => silent('thinking');

  it('silent twice on an answer to the open complexity question: unanswered both times, "said nothing although a reply is owed"', () => {
    const c = session10({ hybrid: false });
    c.say({ text: 'I would use dynamic programming with a table of the fewest coins for each amount', cat: 'approach', info: DP_INFO });
    c.wait(c.now() + 2);
    expect(c.p.view().pending).toMatch(/complexity/i);
    const r = c.say({ text: 'I think it grows with the amount times the number of coins', cat: 'answer', hybrid: true, cells: [SILENT_THINKING, SILENT_THINKING] });
    expect(r.attempts.map((a) => a.d.unanswered)).toEqual([true, true]);
    expect(r.d.unansweredWhy).toBe('said nothing although a reply is owed');
    expect(r.attempts[1]?.after).toEqual(r.attempts[0]?.before);
  });

  it('guard: an optional reaction (nothing was asked of them) still lets the second silence stand', () => {
    const c = session10({ hybrid: false });
    c.say({ text: 'are the coin values sorted', cat: 'question', gap: 1.2 });
    c.wait(c.now() + 4);
    const r = c.say({ text: 'I would use dynamic programming with a table of the fewest coins for each amount', cat: 'approach', info: DP_INFO, hybrid: true, cells: [SILENT_THINKING, SILENT_THINKING] });
    expect(r.brief.answersPending).toBe(false);
    expect(r.attempts.map((a) => a.d.unanswered)).toEqual([true, undefined]);
    expect(r.d.say).toBeNull();
  });
});
