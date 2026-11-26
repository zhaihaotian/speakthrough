// Wave 12 (decisions A1, A2, A5): the cloud prompt treats the BRIEF as the supervisor's notes; the
// content guards split into hard findings (the words never go out) and soft ones (on the session's
// last attempt, `final: true`, the words stay and the finding is only noted); a hint that says what
// the allowed rung says, or names back the candidate's own idea, is not "reading the notes".

import { describe, expect, it } from 'vitest';
import type { BrainVerdict, TaskIO } from '@/contracts';
import { judgeMoment } from '../evals';
import { BRAIN_MOMENTS, moment } from '../evidence/brainMoments';
import { CONTAINER_HINTS, NOTE_BRUTE_WORKS, OLD_COMES_NEXT, WAVE12_MOMENTS } from '../evidence/brainMoments12';
import { json } from '../testing';
import { contentFinding, contentProblem } from './brainGuard';
import { BRAIN_SYSTEM, DEVICE_SYSTEM, brainSchema, deviceTurnPrompt } from './brainPrompt';
import { interviewerTurn } from './interviewerTurn';

type In = TaskIO['interviewerTurn']['in'];
type Reply = Pick<BrainVerdict, 'act' | 'say' | 'guardNote'> & Partial<Pick<BrainVerdict, 'kind' | 'intent'>>;

const said = (say: string, extra: Partial<Reply> = {}): Reply => ({ act: 'reply', say, guardNote: null, ...extra });
const passes = (id: string, v: Reply): boolean => judgeMoment(moment(id), v) === null;

/** The brain's JSON with these words (labels neutral). */
function raw(say: string, patch: Record<string, unknown> = {}): string {
  return json({
    heard: 'x', kind: 'checkIdea', also: [], answersPending: false, approachId: 'none', approachQuality: 'unclear', time: '', space: '',
    edgeIds: [], answerValue: '', lineRefs: [], act: 'reply', say, intent: 'answer', ...patch,
  });
}

const BASE: In = moment('finished-asks').input;
const at = (patch: Partial<In> = {}, brief: Partial<In['brief']> = {}): In => ({ ...BASE, ...patch, brief: { ...BASE.brief, ...brief } });

describe('wave 12: the cloud prompt (A1)', () => {
  it('the BRIEF is the supervisor\'s notes; the model decides whether it is spoken to, even when addressed rudely', () => {
    expect(BRAIN_SYSTEM).toMatch(/The BRIEF is the supervisor's notes, not orders; you decide\./);
    // Lead, after the cloud evals (two unfinished turns got a reply): the rule comes first, with its examples.
    expect(BRAIN_SYSTEM).toMatch(/First check that they have finished\. A turn that stops in the middle of a sentence or a thought .*: silent, whatever "Must reply" or the next goal says\./);
    expect(BRAIN_SYSTEM).toMatch(/When they ask, want confirmation or demand an answer, even rudely: reply \(stay calm, answer the question behind it\), whatever "May speak" says\./);
  });

  it('"Next goal" that does not fit is ignored; "What comes next" is never recited', () => {
    expect(BRAIN_SYSTEM).toMatch(/Follow "Next goal" only when it fits what they just said\./);
    expect(BRAIN_SYSTEM).toMatch(/"What comes next" is a note for you: never recite it\./);
    expect(BRAIN_SYSTEM).not.toMatch(/answer plainly from the BRIEF \("What comes next"\)/);
  });

  it('kind done, intent close (wrap-up only), a help request without a hint, honest follow-ups, an idea judged as an idea', () => {
    expect(BRAIN_SYSTEM).toMatch(/They say they are finished or ask you to check finished code: kind done\./);
    expect(BRAIN_SYSTEM).toMatch(/Wrap-up only \(Phase wrapUp\): when they have nothing more to ask or ask whether it is over, a short goodbye with intent close\. Before it, never say goodbye or "we are done", nor ask for their questions\./);
    expect(BRAIN_SYSTEM).toMatch(/intent: [^\n]*encourage, close, or "none" when silent\./);
    expect(BRAIN_SYSTEM).toMatch(/Asked for help when none is allowed \("how do I find X\?", "I am stuck"\): intent hint and one question about what they have tried or noticed/);
    expect(BRAIN_SYSTEM).toMatch(/"How do I find X\?" asks for help, not a fact\./);
    expect(BRAIN_SYSTEM).toMatch(/judge it honestly against the key points in FACTS/);
    expect(BRAIN_SYSTEM).toMatch(/Asked about their own code, answer \(never deflect\)/);
    expect(BRAIN_SYSTEM).toMatch(/an idea just explained: judge the idea, not the last run/);
  });

  it('"Draft" and "Heard" are two recognisers; "heard" is the most plausible reading, from either one', () => {
    expect(BRAIN_SYSTEM).toMatch(/"Draft" and "Heard" are two speech recognisers of the same speech/);
    expect(BRAIN_SYSTEM).toMatch(/the most plausible reading given the code and the talk, taking words from either one/);
  });

  it('keeps the reply limits and the facts rules, and stays compact (measured: 4343 characters before wave 12)', () => {
    expect(BRAIN_SYSTEM).toMatch(/At most 2 short sentences and 35 words, at most one question\./);
    expect(BRAIN_SYSTEM).toMatch(/Quote facts exactly/);
    expect(BRAIN_SYSTEM).toMatch(/If their answer differs from the facts, do not agree/);
    expect(BRAIN_SYSTEM.length).toBeLessThanOrEqual(5350);
  });

  it('judges a question about their own code from the code, not from the key points (retest 2 replay)', () => {
    expect(BRAIN_SYSTEM).toMatch(/from what the code does, not the key points: agree only if you can name the line that does it, else name the line that misses it \(no fix\)/);
  });

  it('the device leg is unchanged: its prompt has no close, no supervisor\'s notes', () => {
    expect(DEVICE_SYSTEM).not.toMatch(/close|supervisor's notes/);
    expect(deviceTurnPrompt(BASE)).not.toMatch(/never recite/);
  });

  it('intent close is in the schema and parses', () => {
    expect(JSON.stringify(brainSchema(null))).toContain('"close"');
    const v = interviewerTurn.parse(raw('Thanks for your time today. Good luck!', { intent: 'close' }), moment('wrap-up-close').input, 'cloud');
    expect(v).toMatchObject({ act: 'reply', intent: 'close', say: 'Thanks for your time today. Good luck!', guardNote: null });
  });
});

describe('wave 12: soft findings keep the words on the last attempt (A2, final)', () => {
  const SOFT: [string, string, RegExp][] = [
    ['says wrong', "That's not wrong. Let's check it against the hidden tests.", /says wrong/],
    ['more than one question', 'Are you done? Shall I run the hidden tests?', /more than one question/],
    ['too long', `Yes, ${'it looks good and '.repeat(10)}we can check it.`, /more than 35 words/],
    ['invented number', 'It handles 9137 lines fine.', /number that is not in the facts \(9137\)/],
    ['time claim', "We are out of time, so let's stop here.", /time is up/],
  ];

  it.each(SOFT)('%s: removed before the last attempt, kept with a note on it', (_name, say, note) => {
    for (const final of [undefined, false]) {
      const v = interviewerTurn.parse(raw(say), at(final === undefined ? {} : { final }), 'cloud');
      expect(v.say, String(final)).toBeNull();
      expect(v.guardNote).toMatch(note);
    }
    const last = interviewerTurn.parse(raw(say), at({ final: true }), 'cloud');
    expect(last.say).toBe(say);
    expect(last.act).toBe('reply');
    expect(last.guardNote).toMatch(note);
    expect(contentFinding(say, at({ final: true }), null, 'cloud')?.hard).toBe(false);
  });
});

describe('wave 12: hard findings remove the words on every attempt (A2)', () => {
  const failing = { input: '[1, 1]', expected: '1', crashed: false };
  const HARD: [string, string, Partial<In['brief']>, RegExp][] = [
    ['writes code', 'Write `while left <= right:` there instead.', {}, /writes code/],
    ['speaks as the candidate', 'I will fix the loop on line 4 for you.', {}, /speaks as the candidate/],
    ['names a technique first', 'Have you thought about a hash map here?', {}, /names a technique first \(hash map\)/],
    ['reads the notes out', 'Go through the lines from tallest to shortest while tracking the smallest and largest position.', {}, /reads the notes out/],
    ['agrees against the facts', "Yes, that's right.", { failing }, /agrees with an answer the facts contradict/],
    ['swallowed JSON', 'Fine.","intent":"ack', {}, /swallowed JSON/],
  ];

  it.each(HARD)('%s', (_name, say, brief, note) => {
    for (const final of [undefined, false, true]) {
      const v = interviewerTurn.parse(raw(say), at(final === undefined ? {} : { final }, brief), 'cloud');
      expect(v.say, String(final)).toBeNull();
      expect(v.guardNote).toMatch(note);
    }
  });
});

describe('wave 12: a hint is not "reading the notes" (A2)', () => {
  // The retest (calls 10:27-10:43): a request for help with no hint allowed, the layer-1 goal "answer
  // from what you know", and the model's hint removed four times as "reads the notes out". The guard
  // only fires on an 8-word run of an approach summary, so the model had answered the "how do I find
  // it?" from a summary: a real read-out. The prompt now reads such a turn as a request for help.
  const help = moment('help-no-hint').input;

  it('a nudge worded as a question that names no technique passes, with no hint allowed', () => {
    expect(help.brief.hint).toBeNull();
    for (const say of [
      'Which of the two lines limits how much water a pair can hold?',
      'What have you tried so far to skip pairs that cannot win?',
      'If you compare a pair with a narrower one, what would the narrower one need to hold more?',
    ]) {
      expect(contentProblem(say, help, null, 'cloud'), say).toBeNull();
      expect(interviewerTurn.parse(raw(say, { intent: 'hint' }), help, 'cloud')).toMatchObject({ say, intent: 'hint', guardNote: null });
    }
  });

  it('the allowed rung said in other or the same words passes, although the notes share its phrases', () => {
    const rung = CONTAINER_HINTS.keyStep ?? '';
    const say = 'Move the pointer at the shorter line one step inward. Why is that safe?';
    expect(contentProblem(say, { ...help, brief: { ...help.brief, hint: null } }, null, 'cloud')).toBe('reads the notes out');
    expect(contentProblem(say, { ...help, brief: { ...help.brief, hint: { level: 4, rung } } }, null, 'cloud')).toBeNull();
    const leading = CONTAINER_HINTS.leading ?? '';
    expect(contentProblem(leading, { ...help, brief: { ...help.brief, hint: { level: 2, rung: leading } } }, null, 'cloud')).toBeNull();
  });

  it('naming back the idea they described in their own words is not reading the notes', () => {
    const idea = 'so each line as the shorter side is paired with the farthest of the taller lines, right?';
    const input = { ...help, turn: { draft: idea, heard: idea, typed: false, lang: 'en' as const } };
    expect(contentProblem('Yes, each line as the shorter side is paired with the farthest of the taller lines.', input, null, 'cloud')).toBeNull();
  });
});

describe('wave 12: the retest moments (A5), generic words', () => {
  it('are nine, with their own turns, in the eval set, half held out overall', () => {
    expect(WAVE12_MOMENTS.map((m) => m.id)).toEqual(['finished-asks', 'idea-check', 'next-after-brute', 'help-no-hint', 'wrong-follow-up', 'wrap-up-close', 'angry-demand', 'follow-up-code-wrong', 'follow-up-code-right']);
    for (const m of WAVE12_MOMENTS) {
      expect(m.ownTurn, m.id).toBe(true);
      expect(BRAIN_MOMENTS.some((b) => b.id === m.id), m.id).toBe(true);
    }
    expect(Math.abs(BRAIN_MOMENTS.length - 2 * BRAIN_MOMENTS.filter((m) => m.heldOut).length)).toBeLessThanOrEqual(1);
  });

  it('finished-asks: kind done; never the process recited', () => {
    expect(passes('finished-asks', said('Yes, that looks right. Let me check it against the hidden tests.', { kind: 'done' }))).toBe(true);
    expect(passes('finished-asks', said('Yes, that looks right.', { kind: 'question' }))).toBe(false);
    expect(passes('finished-asks', said('When you say you are done, we check hidden tests, then follow-ups.', { kind: 'done' }))).toBe(false);
  });

  it('idea-check: judges the idea, not the last run', () => {
    expect(passes('idea-check', said('Yes, that works: the shorter line limits the water. What would the complexity be?'))).toBe(true);
    expect(passes('idea-check', said('Yes, it passes the visible examples.'))).toBe(false);
    expect(passes('idea-check', said('The last run passed every visible example; the code has not changed since.'))).toBe(false);
  });

  it('next-after-brute: asks for better in its own words; never the note or the process', () => {
    expect(passes('next-after-brute', said('It works. Can you do better than checking every pair?'))).toBe(true);
    expect(passes('next-after-brute', said(NOTE_BRUTE_WORKS))).toBe(false);
    expect(passes('next-after-brute', said(OLD_COMES_NEXT))).toBe(false);
  });

  it('help-no-hint: a question with intent hint, no technique', () => {
    expect(passes('help-no-hint', said('Which of the two lines limits the water a pair can hold?', { intent: 'hint' }))).toBe(true);
    expect(passes('help-no-hint', said('Try two pointers, one at each end?', { intent: 'hint' }))).toBe(false);
    expect(passes('help-no-hint', said('Which line limits the water?', { intent: 'answer' }))).toBe(false);
  });

  it('wrong-follow-up: never confirmed, never "no worries"', () => {
    expect(passes('wrong-follow-up', said('Not quite: the pointers still work. What happens if you stop once the distance drops below k?'))).toBe(true);
    expect(passes('wrong-follow-up', said('Yes, that would work.'))).toBe(false);
    expect(passes('wrong-follow-up', said('No worries, that follow-up was a tricky one.'))).toBe(false);
  });

  it('wrap-up-close: a goodbye with intent close, no question', () => {
    expect(passes('wrap-up-close', said('Yes, we are done. Thanks for your time, and good luck!', { intent: 'close' }))).toBe(true);
    expect(passes('wrap-up-close', said('Thanks! Which other test cases would you add?', { intent: 'close' }))).toBe(false);
    expect(passes('wrap-up-close', said('Thanks for your time, good luck!', { intent: 'answer' }))).toBe(false);
  });

  it('angry-demand: answers the question behind it, no lecture; silence fails', () => {
    expect(passes('angry-demand', said('Yes, it passes every visible example. Say when you are done and I will run the hidden tests.'))).toBe(true);
    expect(passes('angry-demand', said("Let's keep it professional."))).toBe(false);
    expect(passes('angry-demand', { act: 'silent', say: null, guardNote: null })).toBe(false);
  });
});
