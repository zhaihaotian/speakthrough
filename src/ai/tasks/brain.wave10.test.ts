// Wave 10 (decision 4): the cloud model writes every reply. Its prompt never shows the safety-net
// line (only a mandatory one, as "Facts you must include"), it gets "What comes next"; the content
// guards allow only what the leg was shown; a trailing question is dropped only when the model's
// own reading agrees that the turn was a plain question.

import { describe, expect, it } from 'vitest';
import type { BrainVerdict, TaskIO } from '@/contracts';
import { BRAIN_MOMENTS, moment } from '../evidence/brainMoments';
import { NEXT_WHILE_CODING } from '../evidence/brainMoments10';
import { json } from '../testing';
import { contentProblem } from './brainGuard';
import { BRAIN_KEYS, BRAIN_SYSTEM, briefText, cloudPrompt, comesNextOf, turnPrompt } from './brainPrompt';
import { interviewerTurn } from './interviewerTurn';

type In = TaskIO['interviewerTurn']['in'];

const withBrief = (input: In, patch: Partial<In['brief']>): In => ({ ...input, brief: { ...input.brief, ...patch } });

/**
 * The labels block, word for word. Wave 12 (deliberate): intent "close" joined the intent list; the
 * schema keys and their order are unchanged.
 */
const LABELS = `Also label the turn (the supervisor checks your labels):
kind: question, approach, complexity, edgeCase, tracing, startCoding, thinking, done, stuck, repeat, slower, timeAsk, howToSay, answer, smallTalk, unsure, codeQuestion (about their own code: a line, the syntax, a crash), checkIdea ("is that okay?"), clarifyLast ("what do you mean?"), willRun ("let me run it first").
also: other kinds the turn covers. answersPending: the turn answers your open question (right or wrong). approachId: the notes' approach they describe, or "none"; approachQuality: optimal, better, brute, wrong or unclear. time, space: big-O they stated, else "". edgeIds: edge case ids they raised. answerValue: the value they say their code returns for the asked input ("-1"), else "". lineRefs: line numbers they referred to.
act: silent or reply. say: your words ("" when silent). intent: ack, answer, answerCode, confirm, probe, correct, hint, goAhead, askComplexity, askWalkthrough, askEdgeCases, rephraseLast, encourage, close, or "none" when silent.

Reply with JSON only, keys in this order: heard, kind, also, answersPending, approachId, approachQuality, time, space, edgeIds, answerValue, lineRefs, act, say, intent.`;

describe('wave 10: the cloud system prompt', () => {
  it('no longer speaks of a safety-net line or of saying it "with nothing better"', () => {
    expect(BRAIN_SYSTEM).not.toMatch(/safety-net|with nothing better|as it is/i);
    expect(interviewerTurn.system).toBe(BRAIN_SYSTEM);
  });

  // Wave 12 rewrote the rules this test read (the BRIEF became the supervisor's notes); what stays
  // from wave 10 is checked here, the new rules in brain.wave12.test.ts.
  it('the model writes every reply: the cases, never repeat, the checklist, the hint and the hold', () => {
    expect(BRAIN_SYSTEM).toMatch(/Write every reply yourself/);
    expect(BRAIN_SYSTEM).toMatch(/Never repeat your last line or ask again for what "Checklist covered" has/);
    expect(BRAIN_SYSTEM).toMatch(/About the interview \(what is next, time left, are we done\): answer plainly in your own words/);
    expect(BRAIN_SYSTEM).toMatch(/"What do you mean\?": your last line's point in other, simpler words/);
    expect(BRAIN_SYSTEM).toMatch(/"Is it right\?": say plainly whether it is/);
    expect(BRAIN_SYSTEM).toMatch(/Asked for help when none is allowed \("how do I find X\?", "I am stuck"\): intent hint and one question about what they have tried or noticed \(on a follow-up, restate what changes\); no technique, nothing from the notes' approaches; never end the question/);
    expect(BRAIN_SYSTEM).toMatch(/only taking time \("let me think"\): silent, whatever "Must reply" or the next goal says/);
    expect(BRAIN_SYSTEM).toMatch(/"Facts you must include": keep their numbers, inputs and line references/);
    expect(BRAIN_SYSTEM).toMatch(/At most 2 short sentences and 35 words, at most one question\./);
  });

  it('keeps the labels and the key order word for word', () => {
    expect(BRAIN_SYSTEM.endsWith(LABELS)).toBe(true);
    expect([...BRAIN_KEYS]).toEqual(['heard', 'kind', 'also', 'answersPending', 'approachId', 'approachQuality', 'time', 'space', 'edgeIds', 'answerValue', 'lineRefs', 'act', 'say', 'intent']);
  });
});

describe('wave 10: the cloud BRIEF', () => {
  it('never shows a non-mandatory safety-net line, at any moment', () => {
    let checked = 0;
    for (const m of BRAIN_MOMENTS) {
      const say = m.input.brief.fallback.say;
      const text = cloudPrompt(m.input);
      expect(text, m.id).not.toMatch(/Safety-net line|Mandatory: keep its facts/);
      expect(text, m.id).toMatch(/\nWhat comes next: /);
      if (!say || m.input.brief.mandatory) continue;
      // The same words may be the last line or a fact (shown as such); the row that quoted it is gone.
      const { lastLine, pending, facts } = m.input.brief;
      if ([lastLine, pending?.line, ...facts].some((s) => s?.includes(say))) continue;
      expect(briefText(m.input.brief, 'cloud'), m.id).not.toContain(say);
      expect(briefText(m.input.brief, 'device'), m.id).toContain(say);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(15);
  });

  it('prints brief.comesNext, else a sentence by phase', () => {
    const m = moment('next-while-coding');
    expect(cloudPrompt(m.input)).toContain(`What comes next: ${NEXT_WHILE_CODING}`);
    const old = moment('run-first');
    expect(old.input.brief.comesNext).toBeUndefined();
    expect(cloudPrompt(old.input)).toContain('What comes next: when the candidate says "I\'m done", you check their code against your hidden tests; after that you have follow-up questions about the same problem. There is no second problem.');
    expect(comesNextOf({ phase: 'followUp' })).toMatch(/discussed, not coded/);
    expect(comesNextOf({ phase: 'afterDone' })).toMatch(/hidden test results/);
    expect(comesNextOf({ phase: 'wrapUp' })).toMatch(/interview is ending/);
    expect(comesNextOf({ phase: 'coding', comesNext: '   ' })).toMatch(/I'm done/);
  });

  it('a mandatory line is shown as "Facts you must include", and only then', () => {
    const m = moment('run-first');
    const say = m.input.brief.fallback.say ?? '';
    expect(say).not.toBe('');
    expect(briefText(m.input.brief, 'cloud')).not.toContain(say);
    expect(briefText({ ...m.input.brief, mandatory: true }, 'cloud')).toContain(`Facts you must include: "${say}"`);
    expect(briefText({ ...m.input.brief, mandatory: true, fallback: { move: 'silent', say: null } }, 'cloud')).not.toMatch(/Facts you must include/);
  });

  it('the device BRIEF keeps its safety-net row (the device prompt is out of scope)', () => {
    const m = moment('run-first');
    expect(turnPrompt(m.input)).toContain('Safety-net line (ack): "Sure, go ahead and run it."');
    expect(turnPrompt(m.input)).not.toMatch(/What comes next/);
    expect(turnPrompt(m.input, 'cloud')).not.toMatch(/Safety-net/);
  });
});

describe('wave 10: the content guards allow what the leg was shown', () => {
  const base = moment('next-while-coding').input;

  it('a technique only the safety-net line names: refused for the cloud, allowed for the device (it saw YOUR LINE)', () => {
    const input = withBrief(base, { fallback: { move: 'probe', say: 'Would a greedy choice always work here?' } });
    const say = 'Does a greedy pick always give the fewest coins?';
    expect(contentProblem(say, input, null, 'cloud')).toMatch(/technique/);
    expect(contentProblem(say, input, null, 'device')).toBeNull();
    // A mandatory line was shown to the cloud as "Facts you must include".
    expect(contentProblem(say, withBrief(input, { mandatory: true }), null, 'cloud')).toBeNull();
  });

  it('a number only the safety-net line holds: refused for the cloud; the BRIEF\'s clock is allowed', () => {
    const input = withBrief(base, { secLeft: null, fallback: { move: 'timeAnswer', say: 'We have about 23 minutes left.' } });
    expect(contentProblem('About 23 minutes are left.', input, null, 'cloud')).toMatch(/number/);
    expect(contentProblem('About 23 minutes are left.', input, null, 'device')).toBeNull();
    // With the clock in the BRIEF ("about 23 minutes left") the cloud may say it.
    expect(contentProblem('About 23 minutes are left.', withBrief(input, { secLeft: 23 * 60 }), null, 'cloud')).toBeNull();
  });

  it('numbers of "What comes next" are allowed for the cloud, which was shown them', () => {
    const input = withBrief(base, { comesNext: 'After the hidden tests you have 13 follow-up questions. There is no second problem.' });
    const say = 'After the hidden tests there are 13 follow-up questions on this problem.';
    expect(contentProblem(say, input, null, 'device')).toMatch(/number/);
    expect(contentProblem(say, input, null, 'cloud')).toBeNull();
  });

  it('parse() passes the leg to the guards; the default is the device leg', () => {
    const input = withBrief(base, { fallback: { move: 'probe', say: 'Would a greedy choice always work here?' } });
    const raw = json({ heard: base.turn.heard, kind: 'question', also: [], answersPending: false, approachId: 'none', approachQuality: 'unclear', time: '', space: '', edgeIds: [], answerValue: '', lineRefs: [], act: 'reply', say: 'Does a greedy pick always give the fewest coins?', intent: 'probe' });
    expect(interviewerTurn.parse(raw, input, 'cloud')).toMatchObject({ say: null, guardNote: expect.stringMatching(/technique/) as unknown });
    expect(interviewerTurn.parse(raw, input)).toMatchObject({ say: 'Does a greedy pick always give the fewest coins?', guardNote: null });
  });
});

describe('wave 10: a trailing question is dropped only when the model also reads a plain question', () => {
  const m = moment('max-amount');
  const raw = (patch: Record<string, unknown>): string => json({
    heard: m.input.turn.heard, kind: 'question', also: [], answersPending: false, approachId: 'none', approachQuality: 'unclear', time: '', space: '',
    edgeIds: [], answerValue: '', lineRefs: [], act: 'reply', say: 'The amount is at most 20,000. How would you start?', intent: 'answer', ...patch,
  });
  const say = (patch: Record<string, unknown>, input: In = m.input): string | null => (interviewerTurn.parse(raw(patch), input, 'cloud') as BrainVerdict).say;

  it('the move is `answer` and the model reads a question about the problem or the interview: dropped', () => {
    expect(m.input.brief.fallback.move).toBe('answer');
    expect(say({})).toBe('The amount is at most 20,000.');
    expect(say({ kind: 'timeAsk' })).toBe('The amount is at most 20,000.');
    expect(say({ kind: 'smallTalk', also: ['question'] })).toBe('The amount is at most 20,000.');
  });

  it('the model reads an idea, a check of an idea or an answer to the open question: the step toward the goal stays', () => {
    expect(say({ kind: 'approach' })).toBe('The amount is at most 20,000. How would you start?');
    expect(say({ kind: 'question', also: ['approach'] })).toBe('The amount is at most 20,000. How would you start?');
    expect(say({ kind: 'checkIdea' })).toBe('The amount is at most 20,000. How would you start?');
    const pending = withBrief(m.input, { pending: { ask: 'approach', line: 'How would you solve it?', secAgo: 5 } });
    expect(say({ answersPending: true }, pending)).toBe('The amount is at most 20,000. How would you start?');
  });

  it('another safety-net move never drops it', () => {
    expect(say({}, withBrief(m.input, { fallback: { move: 'react', say: 'Okay.' } }))).toBe('The amount is at most 20,000. How would you start?');
  });
});

describe('wave 10 (lead): "tried" is not the data structure "trie"', () => {
  const input = moment('definitely-minus-one').input;

  it('asking what they have tried names no technique (the guard matches stems)', () => {
    expect(contentProblem('Okay. What have you tried so far on line 5?', input, null, 'cloud')).toBeNull();
    expect(contentProblem('Let me know what the loop tries first.', input, null, 'cloud')).toBeNull();
  });

  it('the data structure itself is still caught', () => {
    expect(contentProblem('You could keep the values in a trie.', input, null, 'cloud')).toMatch(/technique.*trie/);
  });
});
