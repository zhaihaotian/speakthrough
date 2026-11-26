// Wave 12, the third full replay of a real interview (Container With Most Water): a demand for a
// verdict left in silence, "did we finish?" that went nowhere, the questions-for-me ask in new words,
// and a brute force sent to be coded. Every phrase here is short, generic and our own.

import { describe, expect, it } from 'vitest';
import { getProblem } from '@/content';
import type { BrainVerdict, PolicyInit, TurnBrief } from '@/contracts';
import { pushOptimizeLine } from '../lines';
import { EVIDENCE_STYLE } from '../fixtures/evidenceCoinChange';
import { SOFT_GUARDS, endsTooEarly, guardReason, tidyClosing } from './brainGuards';
import { demandsReply, demandsVerdict } from './cues';
import { EVIDENCE_CONFIG } from './evidenceDriver';
import { sayAgainIfOwed } from './finalWords';
import { GOAL } from './goals';
import { asksToCodeBrute } from './optimizeAsks';
import { createState } from './state';
import type { State } from './state';
import { GUARD_WHY } from './unansweredWhy';
import { replying } from './wave7-kit';
import type { Cell } from './wave8-kit';
import { coded10, inFollowUp10, session10 } from './wave10-kit';
import type { Session10 } from './wave10-kit';

const PROBLEM = getProblem('container-with-most-water');
if (!PROBLEM) throw new Error('container-with-most-water is missing from the problem bank');
const INIT: PolicyInit = { problem: PROBLEM, style: EVIDENCE_STYLE, config: EVIDENCE_CONFIG };
const BRUTE = { id: 'brute', quality: 'brute' as const };
const say = (words: string, patch: Partial<BrainVerdict> = {}): Cell => () => replying(words, patch);

const verdict = (intent: BrainVerdict['intent'], words = 'x'): BrainVerdict => ({
  heard: 'x', kind: 'approach', also: [], answersPending: false, approach: null, time: null, space: null,
  edgeIds: [], answerValue: null, lineRefs: [], act: 'reply', say: words, intent, guardNote: null,
});
function brief(patch: Partial<TurnBrief> = {}): TurnBrief {
  return {
    callBrain: true, phase: 'discussing', strictness: 'collaborative', secLeft: null, pending: null, lastLine: null,
    answersPending: false, addressed: false, mustReply: false, maySpeak: true, covered: [], missing: [], nextGoal: null,
    comesNext: '', hint: null, facts: [], fallback: { move: 'ack', say: null }, mandatory: false, failing: null, ...patch,
  };
}
const CTX = { facts: { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: false }, text: 'I would check every pair', encourageBefore: null, recent: [] as string[] };

describe('1: a demand for a verdict or a reply is owed one, whatever the classifier said', () => {
  it('reads the demands', () => {
    for (const text of ["Tell me whether I am right.", "tell me if it's correct", 'is it right now?', 'Just answer me.', 'Please respond.',
      'Say something.', 'Are you there?', 'Hello?', 'hello hello']) {
      expect(demandsReply(text), text).toBe(true);
    }
    expect(demandsVerdict("Tell me whether I am right.")).toBe(true);
    for (const text of ['I am thinking about the right pointer', 'so the answer is the best area', 'hello world prints first']) {
      expect(demandsReply(text), text).toBe(false);
    }
  });

  it('on the follow-up, right after the verdict: owed a reply; the same verdict again is said as a restatement on the final attempt', () => {
    const c = inFollowUp10(true);
    const answer = 'Not quite: line 6 never stops early.';
    c.say({ text: 'so I add a check on the distance, did I code it right?', cat: 'question', gap: 1.2,
      cells: [say(answer, { kind: 'question', intent: 'answer' })] });
    const again = say(answer, { kind: 'question', intent: 'answer' });
    const r = c.say({ text: "Tell me whether I am right.", cat: 'thinking', gap: 1.2, final: true, cells: [again, again] });
    expect(r.brief).toMatchObject({ addressed: true, mustReply: true, maySpeak: true });
    // Either verdict goal: the follow-up's own, or the plain one (the wording decides which matches).
    expect([GOAL.checkFollowUp, GOAL.verdict]).toContain(r.brief.nextGoal);
    expect(r.attempts[0]?.d.unansweredWhy).toBe(GUARD_WHY['repeats a recent line']);
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d.say).toBe(`As I said: ${answer}`);
  });

  it('while coding: a verdict demand and a plain "are you there?" get their own goals', () => {
    const c = coded10(true);
    const verdictTurn = c.say({ text: 'is it correct now', cat: 'thinking', gap: 1.2, cells: [say('Yes, line 4 now covers the empty list.', { kind: 'question', intent: 'answer' })] });
    expect(verdictTurn.brief.mustReply).toBe(true);
    expect(verdictTurn.brief.nextGoal).toBe(GOAL.verdict);
    const there = c.say({ text: 'are you there?', cat: 'smallTalk', gap: 1.2, cells: [say('Yes, I am here. Go on with the loop.', { kind: 'question', intent: 'answer' })] });
    expect(there.brief.mustReply).toBe(true);
    expect(there.brief.nextGoal).toBe(GOAL.respond);
    expect(there.d.say).toBe('Yes, I am here. Go on with the loop.');
  });

  it('the restatement is only for a turn that demands that reply again and is owed one', () => {
    const demand = 'just tell me if it is right or not';
    expect(sayAgainIfOwed('Line 4 is fine.', ['Line 4 is fine.'], true, demand)).toBe('As I said: Line 4 is fine.');
    expect(sayAgainIfOwed('Line 4 is fine.', ['Line 4 is fine.'], false, demand)).toBeNull();
    expect(sayAgainIfOwed('Line 4 is fine.', ['Line 4 is fine.'], true, 'can the list be empty?')).toBeNull();
    expect(sayAgainIfOwed('Line 5 is fine.', ['Line 4 is fine.'], false, demand)).toBe('Line 5 is fine.');
  });
});

describe('2: "did we finish?" while the next follow-up is on its way', () => {
  /** A follow-up answered and closed; the next one is offered on a tick after the usual pause. */
  function offered(): Session10 {
    const c = inFollowUp10(true);
    c.say({ text: 'I would keep a table of the ways for each amount and add the ways from smaller amounts', cat: 'answer',
      cells: [say('Right, that covers it.', { kind: 'answer', intent: 'ack', answersPending: true })] });
    for (let k = 0; k < 10 && c.last()?.move !== 'followUp'; k += 1) c.wait(c.now() + 1);
    expect(c.last()?.move).toBe('followUp');
    expect(c.state().followUps.awaitingAsk).toBe(true);
    return c;
  }

  it('its line dropped (the candidate spoke): the offer is taken back, and the turn takes the step', () => {
    const c = offered();
    c.drop('followUp');
    expect(c.state().followUps).toMatchObject({ awaitingAsk: false, offered: 1 });
    const r = c.say({ text: 'So, are we finished now?', cat: 'question', gap: 1.2,
      cells: [say('Yes, we are done with the problem. Great job today!', { kind: 'question', intent: 'close' })] });
    expect(r.brief.fallback.move).toBe('followUp');
    expect(r.brief.nextGoal).toBe(GOAL.flowOneMore);
    expect(r.d.effects).toContain('pickFollowUp');
    // The goodbye stood in for the follow-up's lead-in, which asks nothing: the lead-in is the line.
    expect(r.d.say).toBe(r.brief.fallback.say);
    expect(c.p.view().phase).toBe('followUp');
  });

  it('its line dropped and no turn: the next step comes again after the pause', () => {
    const c = offered();
    c.drop('followUp');
    const at = c.now();
    c.wait(at + 6);
    expect(c.since(at).some((l) => l.move === 'followUp' || l.move === 'selfAssess')).toBe(true);
  });

  it('its line played and not yet reported as asked: no second follow-up is carried', () => {
    const c = offered();
    const r = c.say({ text: 'are we done?', cat: 'question', gap: 1.2, cells: [say('Almost: one more question is coming.', { kind: 'question', intent: 'ack' })] });
    expect(r.brief.mustReply).toBe(true);
    expect(r.d.effects).not.toContain('pickFollowUp');
  });
});

describe('3: "do you have any questions about …?" after the code passed is the wrap-up\'s ask', () => {
  const at = (phase: State['phase']): State => ({ phase } as State);

  it('whatever follows "about", after the code passed; a real question before it', () => {
    for (const words of ['Do you have any questions about this solution?', 'Do you have any other questions about the follow-up?', 'Are there any questions on your side?']) {
      for (const phase of ['afterDone', 'followUp'] as const) expect(endsTooEarly(at(phase), verdict('probe'), words), `${phase}: ${words}`).toBe(true);
      for (const phase of ['discussing', 'coding'] as const) expect(endsTooEarly(at(phase), verdict('probe'), words), `${phase}: ${words}`).toBe(false);
    }
    expect(tidyClosing(at('followUp'), verdict('close', 'Do you have any questions about this solution?'))).toMatchObject({ say: 'Okay.', intent: 'ack' });
  });
});

describe('4: never ask them to code the brute force (CLAUDE.md rule 10)', () => {
  function discussing(patch: Partial<State> = {}): State {
    const s = createState(INIT);
    s.started = true;
    s.phase = 'discussing';
    s.approach = { ...BRUTE };
    return Object.assign(s, patch);
  }
  const ASK = 'That works. How would you implement that?';

  it('is a soft guard with a note that says to ask for better first', () => {
    expect(SOFT_GUARDS).toContain('asks to code the brute force');
    expect(GUARD_WHY['asks to code the brute force']).toMatch(/never ask them to code it/);
  });

  it('refuses a go-ahead or a code ask to a brute force while discussing, once', () => {
    const s = discussing();
    expect(guardReason(s, brief(), verdict('goAhead', ASK), ASK, CTX, { hybrid: true })).toBe('asks to code the brute force');
    expect(guardReason(s, brief(), verdict('goAhead', ASK), ASK, CTX, { hybrid: true, final: true })).toBeNull();
    expect(asksToCodeBrute(s, brief(), verdict('goAhead', 'Sounds good, go ahead.'), 'Sounds good, go ahead.')).toBe(true);
    expect(asksToCodeBrute(s, brief(), verdict('probe', 'Go ahead and code it up.'), 'Go ahead and code it up.')).toBe(true);
    expect(asksToCodeBrute(s, brief(), verdict('probe', 'That works. Can you do better?'), 'That works. Can you do better?')).toBe(false);
  });

  it('lets the go-ahead through once coding it is their choice, for another plan, or after discussing', () => {
    expect(asksToCodeBrute(discussing({ pushedFor: ['brute', 'brute'] }), brief(), verdict('goAhead', ASK), ASK)).toBe(false);
    expect(asksToCodeBrute(discussing(), brief({ fallback: { move: 'goAhead', say: 'Sure, go ahead.' } }), verdict('goAhead', ASK), ASK)).toBe(false);
    expect(asksToCodeBrute(discussing({ approach: { id: 'two-pointers', quality: 'optimal' } }), brief(), verdict('goAhead', ASK), ASK)).toBe(false);
    expect(asksToCodeBrute(discussing({ phase: 'coding' }), brief(), verdict('goAhead', ASK), ASK)).toBe(false);
  });

  it('end to end: refused once with the note; the final attempt asks whether they can do better, and it counts as a push', () => {
    const c = session10({ hybrid: true, init: INIT });
    const ask = say(ASK, { intent: 'goAhead', kind: 'approach', approach: BRUTE, time: 'O(n^2)', space: 'O(1)' });
    const r = c.say({ text: 'I would check every pair of lines with two nested loops, that is O of n squared time and constant space', cat: 'approach',
      info: { approach: BRUTE, time: 'O(n^2)', space: 'O(1)' }, final: true, cells: [ask, ask] });
    expect(r.attempts[0]?.d.unansweredWhy).toBe(GUARD_WHY['asks to code the brute force']);
    expect(r.d).toMatchObject({ say: pushOptimizeLine(), words: 'brain' });
    expect(c.state().pushedFor).toEqual(['brute']);
    expect(c.p.view().pending).toBe('optimize');
  });
});
