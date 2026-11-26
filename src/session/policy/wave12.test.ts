// Wave 12 (the owner's second spoken retest, hybrid): a reply the cloud model wrote is spoken
// unless a HARD guard refuses it, and the model's reading of the turn moves the interview. P1 to P8
// of docs/briefs/iter2/wave12.md. Every phrase here is generic, never the retest's own words.

import { describe, expect, it } from 'vitest';
import type { BrainVerdict, Decision } from '@/contracts';
import { leaveFollowUpLine } from '../lines';
import { DROPPED_GUARDS, HARD_GUARDS, SOFT_GUARDS, GUARD_REASONS, guardReason } from './brainGuards';
import { GOAL } from './goals';
import { LONG_60 } from './wave8-kit';
import type { Cell } from './wave8-kit';
import { replying, silent } from './wave7-kit';
import { DP_INFO } from './wave9-kit';
import { CODE_V2 } from '../fixtures/evidenceCoinChange';
import { coded10, inFollowUp10, session10 } from './wave10-kit';
import type { Session10 } from './wave10-kit';

const say = (words: string, patch: Partial<BrainVerdict> = {}): Cell => () => replying(words, patch);
const QUESTION = { text: 'can the amount be zero', cat: 'question', gap: 1.2 } as const;
const FULL_ANSWER = 'I would keep a table of the number of ways for each amount and add the ways from smaller amounts';

/** The turn ended with the model's words spoken, or with the judge: never the system line. */
function spokenOrJudged(d: Decision, words?: string): void {
  expect(d.unanswered).toBeUndefined();
  if (d.effects.includes('judge')) return;
  expect(d.words).toBe('brain');
  if (words !== undefined) expect(d.say).toBe(words);
}

/**
 * Through the follow-ups to the wrap-up ("I don't know" to each, layer 1's own lines), then every
 * turn in hybrid mode (`h`).
 */
function inWrapUp(): Session10 & { h: Session10['say'] } {
  const c = inFollowUp10(false);
  c.say({ text: "I don't know", cat: 'stuck' });
  c.wait(c.now() + 6);
  if (c.p.view().phase === 'followUp') {
    c.askFollowUp(1);
    c.say({ text: "I don't know", cat: 'stuck' });
    c.wait(c.now() + 6);
  }
  if (c.p.view().phase !== 'wrapUp') throw new Error(`not in the wrap-up: ${c.p.view().phase}`);
  return { ...c, h: (turn) => c.say({ ...turn, hybrid: true }) };
}

describe('P2: the three classes of guard', () => {
  it('every guard reason is in exactly one class', () => {
    for (const reason of GUARD_REASONS) {
      const n = [DROPPED_GUARDS, SOFT_GUARDS, HARD_GUARDS].filter((list) => list.includes(reason)).length;
      expect(n, reason).toBe(1);
    }
  });

  it('without hybrid (no model engine) a dropped guard still refuses; in hybrid it does not', () => {
    const c = coded10(false);
    const s = c.state();
    const brief = c.p.brief({ at: c.now() + 2, heardAt: c.now() + 1, turn: { id: 'x', text: 'okay', draft: 'okay', typed: false, lang: 'en', closedBy: 'silence', startedAt: c.now(), info: { text: 'okay', category: 'question', also: [], approach: null, time: null, space: null, edgeIds: [] } }, facts: { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: false } });
    const v = replying('That is wrong.', { intent: 'ack' }).verdict;
    const ctx = { facts: { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: false }, text: 'okay', encourageBefore: null, recent: [] };
    expect(guardReason(s, brief, v, 'That is wrong.', ctx)).toBe('says wrong');
    expect(guardReason(s, brief, v, 'That is wrong.', ctx, { hybrid: true })).toBeNull();
    // Soft: refused on a normal attempt, kept on the final one. Hard: refused on both.
    expect(guardReason(s, brief, v, LONG_60, ctx, { hybrid: true })).toBe('too long');
    expect(guardReason(s, brief, v, LONG_60, ctx, { hybrid: true, final: true })).toBeNull();
    expect(guardReason(s, brief, v, "I'll add a check for zero.", ctx, { hybrid: true, final: true })).toBe('role confusion');
  });

  it('every soft guard refuses on a normal attempt and keeps the words on the final one (unit)', () => {
    const c = coded10(false);
    const base = c.state();
    const brief = c.p.brief({ at: c.now() + 2, heardAt: c.now() + 1, turn: { id: 'x', text: 'okay', draft: 'okay', typed: false, lang: 'en', closedBy: 'silence', startedAt: c.now(), info: { text: 'okay', category: 'question', also: [], approach: null, time: null, space: null, edgeIds: [] } }, facts: { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: false } });
    const facts = { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: false };
    const ctx = { facts, text: 'okay', encourageBefore: null, recent: [] as string[] };
    type Case = [string, string, Partial<BrainVerdict>, (s: typeof base) => void, Partial<typeof ctx>, Partial<typeof brief>];
    const cases: Case[] = [
      ['turn cut off mid-sentence', 'Okay, that sounds right.', {}, () => {}, { unfinished: true } as never, {}],
      ['tests already ran', 'Sure, go ahead and run it.', {}, (s) => { s.judge.waitingSince = s.now; }, {}, {}],
      ['complexity covered', 'What is the complexity?', { intent: 'askComplexity' }, (s) => {
        s.claims.time = { value: 'O(n)', by: 'candidate' };
        s.claims.space = { value: 'O(n)', by: 'candidate' };
      }, {}, {}],
      ['walkthrough covered', 'Can you walk me through it?', { intent: 'askWalkthrough' }, (s) => { s.verifiedSinceEdit = true; }, {}, {}],
      ['edge cases covered', 'Which other cases would you test?', { intent: 'askEdgeCases' }, (s) => { s.checklist.edgeCases = { at: 1, by: 'candidate', detail: 'x' }; }, {}, {}],
      ['repeats a recent line', 'The amount can be zero.', { intent: 'answer' }, () => {}, { recent: ['The amount can be zero.'] }, {}],
      ['repeats a recent question', 'Got it. So what would you try first here?', { intent: 'probe' }, () => {}, { recent: ['Good. What would you try first here, then?'] }, {}],
      ['too long', LONG_60, {}, () => {}, {}, {}],
      ['hint not allowed', 'Think about smaller amounts.', { intent: 'hint' }, () => {}, {}, { hint: null }],
    ];
    for (const [reason, words, patch, setUp, ctxPatch, briefPatch] of cases) {
      const s = structuredClone(base);
      setUp(s);
      const v = replying(words, { intent: 'ack', ...patch }).verdict;
      const b = { ...brief, ...briefPatch };
      const k = { ...ctx, ...ctxPatch };
      expect(guardReason(s, b, v, words, k, { hybrid: true }), reason).toBe(reason);
      expect(guardReason(s, b, v, words, k, { hybrid: true, final: true }), reason).toBeNull();
    }
  });

  it('a soft guard objects on both attempts: the first is unanswered with the reason, the final one uses the words', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    const long = say(LONG_60, { intent: 'answer', kind: 'question' });
    const r = c.say({ ...QUESTION, hybrid: true, final: true, cells: [long, long] });
    expect(r.attempts[0]?.d.unanswered).toBe(true);
    expect(r.attempts[0]?.d.unansweredWhy).toBe('more than 2 sentences or 35 words');
    spokenOrJudged(r.d, LONG_60);
  });

  it('a soft guard on a turn layer 1 alone would let pass in silence is still asked again (not lost)', () => {
    const c = coded10(false);
    const repeat = (b: Parameters<Cell>[0]) => replying(b.lastLine, { intent: 'answer', kind: 'question' });
    c.wait(c.now() + 3);
    c.say({ ...QUESTION, hybrid: true, cells: [say('The amount can be zero; then the answer is zero coins.', { intent: 'answer', kind: 'question' })] });
    const r = c.say({ text: 'okay so now the loop over the coins', cat: 'thinking', hybrid: true, cells: [repeat] });
    expect(r.d.unanswered).toBe(true);
    expect(r.d.unansweredWhy).toBe('repeats your last line');
  });

  it('a hard guard on the final attempt: the refused words are never said; layer 1\'s line is (fifth replay)', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    const role = say("I'll add a check for zero first.", { intent: 'answer', kind: 'question' });
    const r = c.say({ ...QUESTION, hybrid: true, final: true, cells: [role, role] });
    expect(r.attempts).toHaveLength(2);
    expect(r.attempts[0]?.d.unansweredWhy).toBe('speaks as the candidate');
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d.words).toBe('bank');
    expect(r.d.say ?? '').not.toMatch(/I'll add/);
    expect(r.d.say !== null || r.d.effects.includes('answerQuestion')).toBe(true);
  });

  it('the candidate demands an answer while layer 1 reads it as thinking aloud: the model\'s reply is spoken', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    const words = 'Fair enough. Your loop is right; the table just needs one more slot.';
    const r = c.say({ text: 'come on just tell me already', cat: 'thinking', hybrid: true, cells: [say(words, { intent: 'answer', kind: 'question' })] });
    spokenOrJudged(r.d, words);
  });

  it('the candidate explains the plan while the complexity is asked, the model says go ahead: spoken, and the question is closed', () => {
    const c = session10({ hybrid: true });
    c.say({ text: 'I would use dynamic programming with a table of the fewest coins for each amount', cat: 'approach', info: DP_INFO,
      cells: [say('Sounds good. What are the time and space complexity?', { intent: 'askComplexity', kind: 'approach' })] });
    expect(c.p.view().pending).toBe('complexity');
    const words = 'That is right. Go ahead and write it.';
    const r = c.say({ text: 'so for each amount we look at every coin and take the best one plus one', cat: 'approach', info: DP_INFO,
      cells: [say(words, { intent: 'goAhead', kind: 'approach' })] });
    spokenOrJudged(r.d, words);
    expect(c.p.view().pending).toBeNull();
  });

  it('accepted words that ask a question leave that question pending', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    const r = c.say({ text: 'I think the loop is fine now', cat: 'thinking', hybrid: true,
      cells: [say('Good. Which edge cases would you test?', { intent: 'probe', kind: 'answer' })] });
    spokenOrJudged(r.d);
    expect(c.p.view().pending).toBe('otherCases');
  });
});

describe('P1: judge is acceptance', () => {
  it('they say they think they are finished and ask whether it is right; the model reads done: the hidden tests run', () => {
    const c = coded10(false);
    c.run(true);
    const r = c.say({ text: 'so I think I have finished it, is it right?', cat: 'question', gap: 1.2, hybrid: true, final: true,
      cells: [say('Yes, that looks correct. Let us check it against the hidden tests.', { kind: 'done', intent: 'confirm' })] });
    expect(r.attempts).toHaveLength(1);
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d.effects).toContain('judge');
    expect(r.d.note).not.toBeNull();
    expect(c.p.view().phase).toBe('afterDone');
  });

  it('the same with a silent verdict that reads done, and with checkIdea plus done', () => {
    const silentDone = coded10(false);
    const a = silentDone.say({ text: 'okay I am finished, is that right?', cat: 'question', gap: 1.2, hybrid: true, cells: [() => silent('done')] });
    expect(a.d.effects).toContain('judge');
    const also = coded10(false);
    const b = also.say({ text: 'okay I am finished, is that right?', cat: 'question', gap: 1.2, hybrid: true,
      cells: [say('Yes, it passes the examples.', { kind: 'done', also: ['checkIdea'], intent: 'confirm' })] });
    expect(b.d.effects).toContain('judge');
  });

  it('guard: with rulesMaySpeak absent the old route decides (layer 1 alone reads a question)', () => {
    const c = coded10(false);
    const r = c.say({ text: 'so I think I have finished it, is it right?', cat: 'question', gap: 1.2,
      cells: [say('Yes, that looks correct. Let us check it against the hidden tests.', { kind: 'done', intent: 'confirm' })] });
    expect(r.d.effects).not.toContain('judge');
  });
});

/**
 * Coding after a plan that is not the optimal one (second replay of wave 12: once the stated
 * approach is the optimal one, no ladder hint is granted), so the ladder's hints may be granted.
 */
function codedBrute(): Session10 {
  const c = session10({ hybrid: false });
  c.say({ text: 'I would try all combinations of coins with plain recursion', cat: 'approach', info: { approach: { id: 'plain-recursion', quality: 'brute' } } });
  c.setCode(CODE_V2, c.now() + 5);
  return c;
}

describe('P3: a hint the model wants is granted', () => {
  it('a help request with no hint allowed: unanswered once with the rung, the next attempt gives it and it counts', () => {
    const c = codedBrute();
    c.wait(c.now() + 3);
    const before = c.state();
    const removed: Cell = () => replying(null, { kind: 'question', intent: 'hint', guardNote: 'reads the notes out' });
    const words = 'Think about what the answer for a smaller amount tells you.';
    const r = c.say({ text: 'how can I find the smallest number of coins here?', cat: 'question', gap: 1.2, hybrid: true, final: true,
      cells: [removed, say(words, { kind: 'question', intent: 'hint' })] });
    expect(r.attempts[0]?.brief.hint).toBeNull();
    expect(r.attempts[0]?.d.unanswered).toBe(true);
    expect(r.attempts[0]?.d.unansweredWhy).toMatch(/^a hint is allowed now: the brief gives hint level \d/);
    const level = r.attempts[1]?.brief.hint?.level;
    expect(level).toBeGreaterThan(before.hintLevel);
    expect(r.attempts[1]?.brief.nextGoal).toBe(GOAL.hint);
    spokenOrJudged(r.d, words);
    expect(r.d.move).toBe('hint');
    expect(r.d.hintLevel).toBe(level);
    const after = c.state();
    expect(after.hintLevel).toBe(level);
    expect(after.checklist.hintsUsed).toBe(before.checklist.hintsUsed + 1);
  });

  it('on a single (final) attempt the hint is allowed at once', () => {
    const c = codedBrute();
    c.wait(c.now() + 3);
    const words = 'Think about what the answer for a smaller amount tells you.';
    const r = c.say({ text: 'how can I find the smallest number of coins here?', cat: 'question', gap: 1.2, hybrid: true, final: true,
      cells: [say(words, { kind: 'question', intent: 'hint' })] });
    spokenOrJudged(r.d, words);
    expect(r.d.hintLevel).not.toBeNull();
  });

  it('no rung left: the reason and the goal say to ask what they have tried', () => {
    const c = codedBrute();
    c.wait(c.now() + 3);
    const s = c.state();
    c.p.dispatch({ kind: 'tick', at: c.now() + 0.1 });
    // Use the ladder up through the model's own hints.
    for (let k = 0; k < 6 && c.state().hintLevel < s.cfg.maxHintLevel; k += 1) {
      c.say({ text: `could you help me a bit more, part ${k}`, cat: 'question', gap: 1.2, hybrid: true, final: true,
        cells: [say(`Here is a thought, number ${k + 1}: look at smaller amounts.`, { kind: 'question', intent: 'hint' })] });
      c.wait(c.now() + 3);
    }
    const r = c.say({ text: 'I am still stuck, any more help?', cat: 'question', gap: 1.2, hybrid: true, final: true,
      cells: [say('Think about it more.', { kind: 'question', intent: 'hint' }), say('What have you tried so far?', { kind: 'question', intent: 'hint' })] });
    expect(r.attempts[0]?.d.unansweredWhy).toBe('no hint is left: ask what they have tried so far instead');
    expect(r.attempts[1]?.brief.nextGoal).toBe(GOAL.tried);
    spokenOrJudged(r.d, 'What have you tried so far?');
  });
});

describe('P4: follow-ups', () => {
  it('the brief of a follow-up turn carries the key points, for the model only', () => {
    const c = inFollowUp10(true);
    const r = c.say({ text: 'hmm let me think about it', cat: 'thinking' });
    expect(r.brief.facts.some((f) => f.startsWith('Key points of a good answer (never read out): '))).toBe(true);
  });

  it('accepted words ending in a question keep the follow-up open: no bank line until it is answered', () => {
    const c = inFollowUp10(true);
    const r = c.say({ text: FULL_ANSWER, cat: 'answer',
      cells: [say('Close. What happens when the amount is zero?', { kind: 'answer', intent: 'probe', answersPending: true })] });
    spokenOrJudged(r.d);
    const at = c.now();
    c.wait(at + 30);
    expect(c.since(at)).toEqual([]);
    c.say({ text: 'then there is exactly one way, taking no coins', cat: 'answer',
      cells: [say('Right, that covers it.', { kind: 'answer', intent: 'ack', answersPending: true })] });
    const after = c.now();
    c.wait(after + 8);
    expect(c.since(after).some((l) => l.move === 'followUp' || l.move === 'selfAssess')).toBe(true);
  });

  it('…or 45 s pass with no turn', () => {
    const c = inFollowUp10(true);
    c.say({ text: FULL_ANSWER, cat: 'answer',
      cells: [say('Close. What happens when the amount is zero?', { kind: 'answer', intent: 'probe', answersPending: true })] });
    const at = c.now();
    c.wait(at + 40);
    expect(c.since(at)).toEqual([]);
    c.wait(at + 50);
    expect(c.since(at).some((l) => l.move === 'followUp' || l.move === 'selfAssess')).toBe(true);
  });

  it('"did I get it right?" on the follow-up is answered, never left or deflected', () => {
    const c = inFollowUp10(true);
    const r = c.say({ text: 'so I add a check on the distance, did I get it right?', cat: 'question', gap: 1.2,
      cells: [say('Not quite: the check also has to stop the pointers early.', { kind: 'question', intent: 'answer' })] });
    expect(r.brief.fallback.say).not.toBe(leaveFollowUpLine());
    expect(r.brief.nextGoal).toBe(GOAL.checkFollowUp);
    spokenOrJudged(r.d, 'Not quite: the check also has to stop the pointers early.');
  });

  it('the follow-up goals are honest', () => {
    expect(GOAL.closeFollowUp).toMatch(/whether their idea works/);
    expect(GOAL.closeFollowUp).not.toMatch(/confirm/i);
    expect(GOAL.leaveFollowUp).toMatch(/say they cannot answer/);
  });
});

describe('P5: the wrap-up ends by itself', () => {
  it('intent close in the wrap-up finishes: the words are the last line', () => {
    const c = inWrapUp();
    const words = 'Thanks for your time today. Goodbye.';
    const r = c.h({ text: 'I think it went fine overall', cat: 'answer', cells: [say(words, { kind: 'answer', intent: 'close' })] });
    spokenOrJudged(r.d, words);
    expect(r.d.effects).toContain('finish');
    expect(c.p.view().ended).toBe(true);
  });

  it('"nothing more" after the questions step finishes: the model\'s words, or the closing line on the final attempt with none', () => {
    const run = (cells: (Cell | null)[]) => {
      const c = inWrapUp();
      c.h({ text: 'I think it went fine overall', cat: 'answer', cells: [say('Glad to hear it. Do you have any questions for me?', { kind: 'answer', intent: 'probe' })] });
      expect(c.p.view().pending).toBe('questions');
      const r = c.h({ text: 'no, did we finish?', cat: 'question', gap: 1.2, final: true, cells });
      return { c, r };
    };
    const model = run([say('Yes, we are done. Thank you!', { kind: 'question', intent: 'answer' })]);
    expect(model.r.brief.nextGoal).toBe(GOAL.finish);
    spokenOrJudged(model.r.d, 'Yes, we are done. Thank you!');
    expect(model.r.d.effects).toContain('finish');
    const none = run([null, null]);
    expect(none.r.d.unanswered).toBeUndefined();
    expect(none.r.d.say).not.toBeNull();
    expect(none.r.d.effects).toContain('finish');
  });

  it('a question in the wrap-up is answered and the step stays open', () => {
    const c = inWrapUp();
    c.h({ text: 'I think it went fine overall', cat: 'answer', cells: [say('Glad to hear it. Do you have any questions for me?', { kind: 'answer', intent: 'probe' })] });
    const r = c.h({ text: 'how would you have solved the follow-up?', cat: 'question', gap: 1.2,
      cells: [say('I would track the distance before moving either side.', { kind: 'question', intent: 'answer' })] });
    spokenOrJudged(r.d);
    expect(c.p.view().ended).toBe(false);
    expect(c.p.view().pending).toBe('questions');
  });

  it('no technical checklist goal in the wrap-up; a mislabelled "questions for me" line opens the questions step', () => {
    const c = inWrapUp();
    const technical = [GOAL.otherCases, GOAL.complexity, GOAL.walkthrough];
    const r1 = c.h({ text: 'I think it went fine overall', cat: 'answer', cells: [say('Thanks. Do you have any questions for me?', { kind: 'answer', intent: 'askEdgeCases' })] });
    expect(c.p.view().pending).toBe('questions');
    const r2 = c.h({ text: 'okay cool', cat: 'smallTalk', cells: [() => silent('smallTalk')] });
    for (const r of [r1, r2]) expect(technical).not.toContain(r.brief.nextGoal);
  });

  it('a wrap-up with nothing pending and no turn for 60 s ends with the closing line', () => {
    const c = inWrapUp();
    // The model words layer 1's "any questions?" step without asking it: nothing is pending.
    c.h({ text: 'I think it went fine overall', cat: 'answer', cells: [say('Glad to hear it.', { kind: 'answer', intent: 'ack' })] });
    expect(c.p.view().pending).toBeNull();
    const at = c.now();
    c.wait(at + 50);
    expect(c.p.view().ended).toBe(false);
    c.wait(at + 70);
    expect(c.p.view().ended).toBe(true);
    expect(c.since(at).at(-1)?.words).toBe('bank');
  });
});

describe('P6: comesNext and the goals cannot be read out as a reply', () => {
  it('comesNext is notes about them, never a sentence to the candidate, and names the natural next step', () => {
    const fresh = session10({ hybrid: true });
    const a = fresh.say({ text: 'hmm let me think', cat: 'thinking' }).brief.comesNext ?? '';
    expect(a).toMatch(/^They have not explained an approach yet; the natural next step/);
    const c = coded10(true);
    const b = c.say({ text: 'okay so now the loop', cat: 'thinking' }).brief.comesNext ?? '';
    expect(b).toMatch(/suggest running it/);
    c.run(true);
    const p = c.say({ text: 'hmm okay', cat: 'thinking' }).brief.comesNext ?? '';
    expect(p).toMatch(/treat it as done/);
    for (const text of [a, b, p]) {
      expect(text).not.toMatch(/\bwhen you say\b|\byou are done\b|\byour code\b/i);
      expect(text).toMatch(/^They|^Their/);
    }
  });

  it('a working brute force: the natural next step is to ask whether they can do better', () => {
    const c = session10({ hybrid: true });
    const brute = { id: 'plain-recursion', quality: 'brute' } as const;
    c.say({ text: 'I would try every combination of coins', cat: 'approach', info: { approach: brute },
      // Third replay of wave 12: a go-ahead to code a brute force is refused once (rule 10), so the
      // model only acknowledges the plan here; they start coding it anyway.
      cells: [say('Okay, that would work.', { kind: 'approach', intent: 'ack', approach: brute })] });
    c.setCode('def f(coins, amount):\n    return 0\n', c.now() + 5);
    c.run(true);
    const r = c.say({ text: 'hmm okay', cat: 'thinking' });
    expect(r.brief.comesNext).toMatch(/can do better/);
  });

  it('the flow goal tells them their next step, never the process', () => {
    expect(GOAL.flow).toBe('Tell them their next step in your own words; never recite the process.');
  });

  it('"is it correct?" right after they explained an idea: the goal judges the idea, not the last run', () => {
    const c = coded10(true);
    c.run(true);
    c.say({ text: 'I think I can also go from the largest coin down and stop early', cat: 'approach', info: DP_INFO });
    const r = c.say({ text: 'is it correct?', cat: 'checkIdea', gap: 1.2 });
    expect(r.brief.nextGoal?.startsWith(GOAL.checkIdea)).toBe(true);
  });
});

describe('P7: edge cases on the checklist from the model\'s label', () => {
  it('a turn the model labels edgeCase that names an unusual input records the item', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    c.say({ text: 'what if the coin list is empty?', cat: 'question', gap: 1.2, hybrid: true,
      cells: [say('Then no amount above zero can be made.', { kind: 'edgeCase', intent: 'answer' })] });
    const item = c.p.view().checklist.edgeCases;
    expect(item).toBeDefined();
    expect(item?.by).toBe('candidate');
  });

  it('…answering the interviewer\'s question about cases: by the interviewer', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    c.say({ text: 'I think the loop is fine now', cat: 'thinking', hybrid: true,
      cells: [say('Good. Which edge cases would you test?', { intent: 'probe', kind: 'answer' })] });
    c.say({ text: 'maybe an empty list, or a single coin', cat: 'answer', hybrid: true,
      cells: [say('Good, both of those matter.', { kind: 'edgeCase', intent: 'ack', answersPending: true })] });
    expect(c.p.view().checklist.edgeCases?.by).toBe('interviewer');
  });

  it('a label without an unusual input named records nothing; rulesMaySpeak absent records nothing new', () => {
    const c = coded10(false);
    c.wait(c.now() + 3);
    c.say({ text: 'I think it will be fine', cat: 'thinking', hybrid: true, cells: [() => silent('edgeCase')] });
    expect(c.p.view().checklist.edgeCases).toBeUndefined();
    const own = coded10(false);
    own.wait(own.now() + 3);
    own.say({ text: 'what if the coin list is empty?', cat: 'question', gap: 1.2, cells: [() => silent('edgeCase')] });
    expect(own.p.view().checklist.edgeCases).toBeUndefined();
  });
});
