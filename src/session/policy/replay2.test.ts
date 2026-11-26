// Wave 12, the second full replay of a real interview (Container With Most Water): hints nobody asked
// for, "did we finish?" in a follow-up answered as a question about the problem (and a goodbye), and
// "give me a test case" read as thinking aloud. Every phrase here is short, generic and our own.

import { describe, expect, it } from 'vitest';
import { getProblem } from '@/content';
import type { BrainVerdict, CandidateTurn, PolicyInit, UtteranceCategory } from '@/contracts';
import { EVIDENCE_STYLE } from '../fixtures/evidenceCoinChange';
import { endsTooEarly, tidyClosing } from './brainGuards';
import { asksForExample } from './cues';
import { EVIDENCE_CONFIG } from './evidenceDriver';
import { flowQuestion } from './flow';
import { GOAL } from './goals';
import { hintMayBeGranted } from './hintGrant';
import { createState } from './state';
import type { State } from './state';
import { aiNoteWhy } from './unansweredWhy';
import { replying } from './wave7-kit';
import type { Cell } from './wave8-kit';
import { inFollowUp10, session10 } from './wave10-kit';

const PROBLEM = getProblem('container-with-most-water');
if (!PROBLEM) throw new Error('container-with-most-water is missing from the problem bank');
const INIT: PolicyInit = { problem: PROBLEM, style: EVIDENCE_STYLE, config: EVIDENCE_CONFIG };
const BRUTE = { id: 'brute', quality: 'brute' as const };
const TWO_POINTERS = { id: 'two-pointers', quality: 'optimal' as const };
const TECHNIQUE_NOTE = 'names a technique first (nested loop)';
const say = (words: string, patch: Partial<BrainVerdict> = {}): Cell => () => replying(words, patch);
const removed = (patch: Partial<BrainVerdict> = {}): Cell => () => replying(null, { guardNote: TECHNIQUE_NOTE, ...patch });

const verdict = (kind: UtteranceCategory, intent: BrainVerdict['intent'] = 'hint', say: string | null = 'x'): BrainVerdict => ({
  heard: 'x', kind, also: [], answersPending: false, approach: null, time: null, space: null,
  edgeIds: [], answerValue: null, lineRefs: [], act: 'reply', say, intent, guardNote: null,
});
const turn = (text: string, category: UtteranceCategory): CandidateTurn => ({
  id: 't', text, draft: text, typed: false, lang: 'en', closedBy: 'silence', startedAt: 0,
  info: { text, category, also: [], approach: null, time: null, space: null, edgeIds: [] },
});
function stateIn(phase: State['phase'], approach: State['approach'] = null): State {
  const s = createState(INIT);
  s.started = true;
  s.phase = phase;
  s.approach = approach;
  return s;
}

describe('A: a hint is granted only on a turn that asks for help', () => {
  it('never on an idea to check, a complexity, a plan or an answer', () => {
    const s = stateIn('coding', BRUTE);
    expect(hintMayBeGranted(s, verdict('checkIdea'), turn('Is it correct?', 'checkIdea'))).toBe(false);
    expect(hintMayBeGranted(s, verdict('complexity'), turn('I think it is O of n, n is the number of heights', 'complexity'))).toBe(false);
    expect(hintMayBeGranted(s, verdict('approach'), turn('I would move the shorter side inward', 'approach'))).toBe(false);
    expect(hintMayBeGranted(s, verdict('answer'), turn('it returns the best area', 'answer'))).toBe(false);
    expect(hintMayBeGranted(s, verdict('stuck'), turn('Is it correct?', 'checkIdea'))).toBe(false);
  });

  it('on a help request or a stuck turn, by layer 1, by the model or in words', () => {
    const s = stateIn('coding', BRUTE);
    expect(hintMayBeGranted(s, verdict('question'), turn('how do I find the farthest taller line?', 'question'))).toBe(true);
    expect(hintMayBeGranted(s, verdict('question'), turn('could you help me a bit?', 'question'))).toBe(true);
    expect(hintMayBeGranted(s, verdict('thinking'), turn('hmm I am stuck here', 'stuck'))).toBe(true);
    expect(hintMayBeGranted(s, verdict('stuck'), turn('hmm not sure where this goes', 'thinking'))).toBe(true);
    expect(hintMayBeGranted(stateIn('discussing'), verdict('question'), turn('where do I start?', 'question'))).toBe(true);
  });

  it('never on the ladder once the approach they stated is the optimal one; the follow-up keeps its own hint', () => {
    expect(hintMayBeGranted(stateIn('coding', TWO_POINTERS), verdict('stuck'), turn('I am stuck, any hint?', 'stuck'))).toBe(false);
    expect(hintMayBeGranted(stateIn('followUp', TWO_POINTERS), verdict('stuck'), turn('I am stuck, any hint?', 'stuck'))).toBe(true);
  });

  /** They described the brute force and are coding it. */
  function coding(approach: typeof BRUTE | typeof TWO_POINTERS) {
    const c = session10({ hybrid: true, init: INIT });
    c.say({ text: 'I keep one index at each side and always move the shorter side, that is O of n time', cat: 'approach', info: { approach },
      cells: [say('Sounds good, go ahead.', { intent: 'goAhead', kind: 'approach', approach, time: 'O(n)', space: 'O(1)' })] });
    c.setCode('def max_area(heights):\n    best = 0\n    for i in range(len(heights)):\n        pass\n    return best\n', c.now() + 5);
    return c;
  }

  it('"is it correct?" whose reply the AI layer removed as a technique: asked again with that reason, no hint', () => {
    for (const approach of [BRUTE, TWO_POINTERS]) {
      const c = coding(approach);
      const before = c.state();
      const answer = 'Yes, that idea holds: moving the shorter side never loses the best pair.';
      const r = c.say({ text: 'Is it correct?', cat: 'checkIdea', gap: 1.2, final: true,
        cells: [removed({ kind: 'checkIdea', intent: 'answer' }), say(answer, { kind: 'checkIdea', intent: 'confirm' })] });
      expect(r.attempts[0]?.d.unanswered).toBe(true);
      expect(r.attempts[0]?.d.unansweredWhy).toBe(aiNoteWhy(TECHNIQUE_NOTE));
      expect(r.attempts[1]?.brief.hint).toBeNull();
      expect(r.d).toMatchObject({ say: answer, words: 'brain', hintLevel: null });
      expect(c.state().checklist.hintsUsed).toBe(before.checklist.hintsUsed);
    }
  });

  it('a complexity answer whose reply was removed the same way gets no hint either', () => {
    const c = coding(TWO_POINTERS);
    const r = c.say({ text: 'I think it would be O of n, n is the number of heights', cat: 'complexity', gap: 1.2, final: true,
      cells: [removed({ kind: 'complexity', intent: 'confirm', time: 'O(n)' }), say('Right, one pass over the heights.', { kind: 'complexity', intent: 'confirm', time: 'O(n)' })] });
    expect(r.attempts.every((a) => a.brief.hint === null && a.d.move !== 'hint')).toBe(true);
    expect(c.state().checklist.hintsUsed).toBe(0);
  });

  it('a hint the model wants on an idea check is refused once as not allowed, and never counted', () => {
    const c = coding(BRUTE);
    const r = c.say({ text: 'Is it correct?', cat: 'checkIdea', gap: 1.2, final: true,
      cells: [say('Think about which side limits the water.', { kind: 'checkIdea', intent: 'hint' }), say('It works; it just checks every pair.', { kind: 'checkIdea', intent: 'confirm' })] });
    expect(r.attempts[0]?.d.unansweredWhy).toBe('gives a hint that is not allowed here');
    expect(r.attempts[1]?.brief.hint).toBeNull();
    expect(c.state().checklist.hintsUsed).toBe(0);
  });
});

describe('B: "did we finish?" after the code passed', () => {
  it('is a question about the flow of the interview', () => {
    for (const text of ['So, are we finished now?', 'Are we all done?', 'Is the interview over?', 'did we finish already?', 'Have we finished?', 'Was that the last question?']) {
      expect(flowQuestion(text), text).toBe(true);
    }
    for (const text of ['did we finish the loop?', 'are we done with the left side here and then the right one']) {
      expect(flowQuestion(text), text).toBe(false);
    }
  });

  it('praise in the same sentence as "today" is a goodbye before the wrap-up', () => {
    const at = (phase: State['phase']): State => ({ phase } as State);
    const words = 'Great job solving this and walking through it today!';
    for (const phase of ['coding', 'afterDone', 'followUp'] as const) expect(endsTooEarly(at(phase), verdict('answer', 'ack'), words)).toBe(true);
    expect(endsTooEarly(at('followUp'), verdict('answer', 'ack'), 'Great job, that handles the empty list.')).toBe(false);
    expect(endsTooEarly(at('wrapUp'), verdict('answer', 'ack'), words)).toBe(false);
    const goodbye = { ...verdict('question', 'close'), say: `Yes, we are all done. ${words}` };
    expect(tidyClosing(at('followUp'), goodbye)).toMatchObject({ say: 'Great job.', intent: 'ack' });
    // Standing in for the self-assessment, the cut words still ask it.
    expect(tidyClosing(at('followUp'), goodbye, "That's all I had. How do you think it went?")).toMatchObject({ say: 'Great job. How do you think it went?', intent: 'probe' });
  });

  /** A follow-up answered, with the model's question keeping the talk open (no timer to the next step). */
  function talked(index: number, c = inFollowUp10(true, null, index), asks = 'Close. What happens when the amount is zero?') {
    c.say({ text: 'I would keep a table of the ways for each amount and add the ways from smaller amounts', cat: 'answer',
      cells: [say(asks, { kind: 'answer', intent: 'probe', answersPending: true })] });
    return c;
  }

  it('in a follow-up with one more due: the goal is to say so and lead into it', () => {
    const c = talked(0);
    const r = c.say({ text: 'So, are we finished now?', cat: 'question', gap: 1.2,
      cells: [say('Not yet, I have one more question for you.', { kind: 'question', intent: 'ack' })] });
    expect(r.brief.mustReply).toBe(true);
    expect(r.brief.fallback.move).toBe('followUp');
    expect(r.brief.nextGoal).toBe(GOAL.flowOneMore);
    expect(r.d.effects).toContain('pickFollowUp');
    expect(r.d.say).toBe('Not yet, I have one more question for you.');
  });

  it('with no follow-up left: the wrap-up\'s first question, and a goodbye is cut to praise plus that question', () => {
    const c = talked(0);
    c.say({ text: 'So, are we finished now?', cat: 'question', gap: 1.2, cells: [say('Not yet, one more question.', { kind: 'question', intent: 'ack' })] });
    c.askFollowUp(1);
    talked(1, c, 'Good. And what if one coin value repeats?');
    const r = c.say({ text: 'Are we all done?', cat: 'question', gap: 1.2,
      cells: [say('Yes, we are all done. Great job solving this and walking through it today!', { kind: 'question', intent: 'close' })] });
    expect(r.brief.fallback.move).toBe('selfAssess');
    expect(r.brief.nextGoal).toBe(GOAL.flowWrapUp);
    expect(r.d.unanswered).toBeUndefined();
    expect(r.d.say).toBe('Great job. How do you think it went?');
    expect(c.p.view().phase).toBe('wrapUp');
    expect(c.p.view().pending).toBe('selfAssess');
  });

  it('with the follow-up still open: not yet, the question again', () => {
    const c = inFollowUp10(true);
    const r = c.say({ text: 'are we done?', cat: 'question', gap: 1.2, cells: [say('Not yet: how would you handle a very large amount?', { kind: 'question', intent: 'rephraseLast' })] });
    expect(r.brief.fallback.move).toBe('rephraseLast');
    expect(r.brief.nextGoal).toBe(GOAL.flowStillOpen);
  });
});

describe('C: "give me a test case" is a request to the interviewer', () => {
  it('is read as a request for an example, not "give me the answer"', () => {
    for (const text of ['Can you give me a test case?', 'can you show me an example?', 'Could I get another example?', 'give me a small input']) {
      expect(asksForExample(text), text).toBe(true);
    }
    for (const text of ['give me the answer', 'let me give an example', 'for example the left side moves']) expect(asksForExample(text), text).toBe(false);
  });

  it('on the open follow-up it is owed a reply with its own goal, and does not answer the follow-up', () => {
    const c = inFollowUp10(true);
    const r = c.say({ text: 'Can you give me a test case?', cat: 'thinking', gap: 1.2,
      cells: [say('Sure: coins one and two, amount four.', { kind: 'question', intent: 'answer' })] });
    expect(r.brief.addressed).toBe(true);
    expect(r.brief.mustReply).toBe(true);
    expect(r.brief.answersPending).toBe(false);
    expect(r.brief.nextGoal).toBe(GOAL.example);
    expect(r.d.say).toBe('Sure: coins one and two, amount four.');
    expect(c.p.view().pending).toBe('followUp');
  });
});
