import { describe, expect, it } from 'vitest';
import type { TaskIO, Turn } from '@/contracts';
import { BadOutputError } from '../json';
import { APPROACHES, AVOID, EXAMPLES, FACTS, FOLLOW_UPS, HINT_LEADING, STATEMENT } from '../fixtures';
import { json } from '../testing';
import { DEFLECTION, UP_TO_YOU, answerClarification } from './answerClarification';
import { classifyApproach } from './classifyApproach';
import { howToSay } from './howToSay';
import { interviewerReply } from './interviewerReply';
import { pickFollowUp } from './pickFollowUp';
import { pickHint } from './pickHint';
import { polishEnglish, tipProblem } from './polishEnglish';
import { rewordProblem } from './rewording';

const fenced = (value: unknown): string => `Here you go:\n\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``;

describe('classifyApproach', () => {
  const input = (utterance: string): TaskIO['classifyApproach']['in'] => ({ utterance, recent: [], approaches: APPROACHES });

  it('rule: keyword scoring on the scripted sessions', () => {
    expect(classifyApproach.rule!(input('I think a sliding window works. I keep the last index where each character appeared, and when I see a repeat, I move the left edge past it.')))
      .toEqual({ id: 'window-last-seen', quality: 'optimal' });
    expect(classifyApproach.rule!(input('The simplest way is to try every starting point and extend it until a character repeats.'))).toEqual({ id: 'brute', quality: 'brute' });
    expect(classifyApproach.rule!(input('Probably. Let me code the brute force first, then improve it.'))).toEqual({ id: 'brute', quality: 'brute' });
    expect(classifyApproach.rule!(input('two pointers and a hash set, I shrink from the left'))).toEqual({ id: 'window-set', quality: 'optimal' });
  });

  it('rule: no keyword means unclear, never wrong; a rejected idea does not count', () => {
    expect(classifyApproach.rule!(input('maybe some kind of loop'))).toEqual({ id: null, quality: 'unclear' });
    expect(classifyApproach.rule!(input(''))).toEqual({ id: null, quality: 'unclear' });
    expect(classifyApproach.rule!(input('instead of the brute force I keep the last index of each character'))).toEqual({ id: 'window-last-seen', quality: 'optimal' });
    expect(classifyApproach.rule!(input("I don't want to do two loops"))).toEqual({ id: null, quality: 'unclear' });
  });

  it('rule: on a tie the earlier (weaker) approach wins', () => {
    expect(classifyApproach.rule!(input('two loops with a hash set'))).toEqual({ id: 'brute', quality: 'brute' });
  });

  it('parse: quality follows the matched tier, whatever the model claims', () => {
    expect(classifyApproach.parse(json({ id: 'brute', verdict: 'match' }), input('x'))).toEqual({ id: 'brute', quality: 'brute' });
    expect(classifyApproach.parse(json({ id: 'Window-Set', verdict: 'wrong' }), input('x'))).toEqual({ id: 'window-set', quality: 'optimal' });
    expect(classifyApproach.parse(fenced({ id: 'window-last-seen', verdict: 'match' }), input('x'))).toEqual({ id: 'window-last-seen', quality: 'optimal' });
  });

  it('parse: within one tier, the approach the candidate clearly named wins over the model\'s pick', () => {
    const said = 'two pointers left and right and a hash set i shrink from the left when there is a repeat';
    expect(classifyApproach.parse(json({ id: 'window-last-seen', verdict: 'match' }), input(said))).toEqual({ id: 'window-set', quality: 'optimal' });
    // Never across tiers: the model's reading of the idea decides the quality.
    expect(classifyApproach.parse(json({ id: 'brute', verdict: 'match' }), input(said))).toEqual({ id: 'brute', quality: 'brute' });
    // Weak evidence leaves the model's pick alone.
    expect(classifyApproach.parse(json({ id: 'window-last-seen', verdict: 'match' }), input('a window and a set'))).toEqual({ id: 'window-last-seen', quality: 'optimal' });
  });

  it('parse: no match is wrong only when the model says the idea cannot work', () => {
    expect(classifyApproach.parse(json({ id: 'none', verdict: 'wrong' }), input('x'))).toEqual({ id: null, quality: 'wrong' });
    expect(classifyApproach.parse(json({ id: 'none', verdict: 'unclear' }), input('x'))).toEqual({ id: null, quality: 'unclear' });
    expect(classifyApproach.parse(json({ id: '', verdict: 'match' }), input('x'))).toEqual({ id: null, quality: 'unclear' });
  });

  it('parse: an invented id or no JSON is a failed attempt', () => {
    expect(() => classifyApproach.parse(json({ id: 'dynamic-programming', verdict: 'match' }), input('x'))).toThrow(BadOutputError);
    expect(() => classifyApproach.parse('It is the sliding window.', input('x'))).toThrow(BadOutputError);
  });
});

describe('answerClarification', () => {
  const input = (question: string, secLeft: number | null = 1500): TaskIO['answerClarification']['in'] => ({ question, recent: [], statement: STATEMENT, examples: EXAMPLES, facts: FACTS, avoid: AVOID, secLeft });

  it('prefilter: the clock answers time questions', () => {
    expect(answerClarification.prefilter!(input('how much time do we have left', 14 * 60 + 40))).toEqual({ answer: 'We have about 15 minutes left.' });
    expect(answerClarification.prefilter!(input('how much time do I have', 40))).toEqual({ answer: 'We have about a minute left.' });
    expect(answerClarification.prefilter!(input('how much time is left', null))?.answer).toMatch(/no time limit/);
    expect(answerClarification.prefilter!(input('Can the string be empty?'))).toBeNull();
  });

  it('rule: answers from the matching facts, in the order asked', () => {
    expect(answerClarification.rule!(input('Can the string be empty? And is it case-sensitive?'))).toEqual({
      answer: 'The string can be empty. Return 0 for an empty string. It is case-sensitive: uppercase and lowercase letters count as different characters.',
    });
    expect(answerClarification.rule!(input('how long can the string be')).answer).toBe('The string has at most 100,000 characters.');
    expect(answerClarification.rule!(input('For the stream, can I assume the characters are ASCII?')).answer).toMatch(/Unicode/);
    expect(answerClarification.rule!(input('should i return the substring itself or just the length')).answer).toMatch(/only the length/);
    expect(answerClarification.rule!(input('does case matter')).answer).toMatch(/case-sensitive/);
    expect(answerClarification.rule!(input('what characters can appear in it')).answer).toMatch(/Unicode/);
    expect(answerClarification.rule!(input('are there any constraints on the input size')).answer).toBe('The string has at most 100,000 characters.');
  });

  it('rule: says it is up to the candidate when the notes do not cover it, and never reveals an unasked fact', () => {
    expect(answerClarification.rule!(input('will several threads call this at once'))).toEqual({ answer: UP_TO_YOU });
    expect(answerClarification.rule!(input('should I use a sliding window'))).toEqual({ answer: DEFLECTION });
    expect(answerClarification.rule!(input('in that case what is the string like'))).toEqual({ answer: UP_TO_YOU });
    expect(answerClarification.rule!(input('is the string null terminated'))).toEqual({ answer: UP_TO_YOU });
    expect(answerClarification.rule!({ ...input('anything'), facts: [] })).toEqual({ answer: UP_TO_YOU });
    // One shared everyday word ("letter") is not enough to reveal a fact nobody asked about.
    expect(answerClarification.rule!(input('is every letter its own token'))).toEqual({ answer: UP_TO_YOU });
    expect(answerClarification.rule!(input('will the letters come in one line'))).toEqual({ answer: UP_TO_YOU });
  });

  it('parse: at most two sentences, read from fenced JSON too', () => {
    expect(answerClarification.parse(fenced({ answer: 'Yes, it can be empty. Return 0 in that case.' }), input('Can the string be empty?'))).toEqual({ answer: 'Yes, it can be empty. Return 0 in that case.' });
    expect(answerClarification.parse(json({ answer: 'One. Two. Three. Four. Five.' }), input('q')).answer).toBe('One. Two.');
    expect(() => answerClarification.parse(json({ answer: '  ' }), input('q'))).toThrow(BadOutputError);
    expect(() => answerClarification.parse('Yes it can.', input('q'))).toThrow(BadOutputError);
  });

  it('parse: an answer that names a technique the candidate did not mention is replaced by the rule answer', () => {
    const leaked = json({ answer: 'Yes, it can be empty. A sliding window with a hash map handles that.' });
    expect(answerClarification.parse(leaked, input('Can the string be empty?')).answer).toBe('The string can be empty. Return 0 for an empty string.');
    // A question about the candidate's own idea gets the fixed deflection, whatever the model wrote.
    const echoed = json({ answer: "I'd like to hear your thinking on the sliding window first." });
    expect(answerClarification.parse(echoed, input('should I use a sliding window')).answer).toBe(DEFLECTION);
    const confirmed = json({ answer: 'Yes, a sliding window approach would be suitable for this problem.' });
    expect(answerClarification.parse(confirmed, input('should i use a sliding window for this')).answer).toBe(DEFLECTION);
  });
});

describe('rewording guards (interviewerReply, pickHint)', () => {
  const LINE = 'Let\'s try one input. What does your code return for "abba"?';

  it.each([
    ['Okay, let\'s try one input. What does your code return for "abba"?', null],
    [LINE, null],
    ['Let\'s try one input. What does your code return for "abab"?', 'quoted input changed'],
    ['Let\'s try one input. What does your code return?', 'quoted input changed'],
    ['Let\'s try one input. I think your code fails. What does it return for "abba"?', 'more sentences'],
    ['Let\'s try one input. Your code returns the wrong value for "abba".', 'question changed'],
    ['Let\'s try one input. With a sliding window, what does your code return for "abba"?', 'names a technique'],
    ['Let\'s try 2 inputs. What does your code return for "abba"?', 'number changed'],
    ['', 'empty'],
  ])('%j → %s', (reworded, problem) => {
    expect(rewordProblem(reworded, LINE)).toBe(problem);
  });

  it('rejects blame, a complexity, code, and rambling', () => {
    expect(rewordProblem("That's wrong. Can you do better?", 'That works. Can you do better?')).toMatch(/wrong/);
    expect(rewordProblem('That works, but it is O(n squared). Can you do better?', 'That works. Can you do better?')).toBe('states a complexity');
    expect(rewordProblem('That works for 100 characters. Can you do better?', 'That works. Can you do better?')).toBe('number changed');
    expect(rewordProblem('That works in O(n). Can you do better?', 'That works. Can you do better?')).toBe('states a complexity');
    expect(rewordProblem('Sounds good. Go ahead and call `max(best, i - left)`.', 'Sounds good. Go ahead and code it.')).toBe('contains code');
    expect(rewordProblem(`Sounds good. ${'Really, truly, go ahead '.repeat(6)}and code it.`, 'Sounds good. Go ahead and code it.')).toBe('much longer');
  });

  it('never asks for the brute force to be coded, even when the candidate brought it up', () => {
    expect(rewordProblem('Sure, go ahead and code the brute force.', 'Sure, go ahead.')).toBe('asks for the brute force');
    expect(rewordProblem('That works. Can you write the brute-force version first?', 'That works. Can you do better?')).toBe('asks for the brute force');
    // A line that already says it (the candidate chose to) may keep saying it.
    expect(rewordProblem('Okay, code the brute force first, then we improve it.', 'Sure, code the brute force first, then we improve it.')).toBeNull();
  });

  it('does not carry the candidate\'s words into a line that the cloud voice will read', () => {
    const said = 'I do not know what to do when the total gets too big in the middle';
    const hint = 'When the sum goes over the target, what could you give up to bring it back down?';
    expect(rewordProblem('You said the total gets too big in the middle: what could you give up to bring it back down?', hint, said)).toBe('quotes the candidate');
    expect(rewordProblem("Let's look at exactly that moment: when the sum goes over the target, what could you give up to bring it back down?", hint, said)).toBeNull();
    // Words the canonical line already has are not a quote.
    expect(rewordProblem(`Okay. ${hint}`.replace('Okay. W', 'Okay, w'), hint, 'when the sum goes over the target I am lost')).toBeNull();
  });

  it('every few-shot example in the two prompts passes the guards it teaches', () => {
    let checked = 0;
    for (const system of [interviewerReply.system, pickHint.system]) {
      for (const m of system.matchAll(/Candidate: "([^"]*)" \| (?:Line|Hint): ("(?:[^"\\]|\\.)*") -> (\{.*\})$/gm)) {
        const canonical = JSON.parse(m[2] ?? '""') as string;
        const reworded = (JSON.parse(m[3] ?? '{}') as { text: string }).text;
        expect(rewordProblem(reworded, canonical, m[1]), reworded).toBeNull();
        checked += 1;
      }
    }
    expect(checked).toBe(6);
  });
});

describe('interviewerReply', () => {
  const recent: Turn[] = [{ who: 'interviewer', text: 'Anything else?' }, { who: 'you', text: 'then I return the best length' }];
  const input = (patch: Partial<TaskIO['interviewerReply']['in']> = {}): TaskIO['interviewerReply']['in'] =>
    ({ move: 'askComplexity', canonical: "What's the time complexity?", recent, strictness: 'strict', ...patch });

  it('keeps a safe rewording and falls back to the canonical line otherwise', () => {
    expect(interviewerReply.parse(json({ text: "And what's the time complexity of that?" }), input())).toEqual({ text: "And what's the time complexity of that?" });
    expect(interviewerReply.parse(json({ text: "It's O(n) with a sliding window, right?" }), input())).toEqual({ text: "What's the time complexity?" });
    expect(interviewerReply.parse(json({ text: 'Good. Now, what is the time complexity? And the space?' }), input())).toEqual({ text: "What's the time complexity?" });
    expect(() => interviewerReply.parse('What is the time complexity?', input())).toThrow(BadOutputError);
  });

  it('never asks the candidate to code the brute force and never says "wrong"', () => {
    const push = input({ move: 'pushOptimize', canonical: 'That works. Can you do better?' });
    expect(interviewerReply.parse(json({ text: 'That works. Can you code the brute force first?' }), push).text).toBe('That works. Can you do better?');
    expect(interviewerReply.parse(json({ text: "That's wrong. Can you do better?" }), push).text).toBe('That works. Can you do better?');
  });

  it('rule and prefilter: the canonical line, word for word', () => {
    expect(interviewerReply.rule!(input())).toEqual({ text: "What's the time complexity?" });
    expect(interviewerReply.prefilter!(input())).toBeNull();
    for (const move of ['opening', 'followUp', 'timeWarning', 'timeAnswer', 'repeat', 'secondProblem'] as const) {
      expect(interviewerReply.prefilter!(input({ move, canonical: 'We have about 10 minutes left.' }))).toEqual({ text: 'We have about 10 minutes left.' });
    }
    // Nothing the candidate said to fit the line to.
    expect(interviewerReply.prefilter!(input({ recent: [{ who: 'interviewer', text: 'Hi.' }] }))).toEqual({ text: "What's the time complexity?" });
  });

  it('prompt: quotes what the candidate said last, the line and the style', () => {
    const prompt = interviewerReply.buildPrompt(input({ strictness: 'collaborative' }));
    expect(prompt).toContain('Earlier:\nInterviewer: Anything else?');
    expect(prompt.endsWith('[collaborative] Candidate: "then I return the best length" | Line: "What\'s the time complexity?" ->')).toBe(true);
  });
});

describe('pickHint', () => {
  const input = (patch: Partial<TaskIO['pickHint']['in']> = {}): TaskIO['pickHint']['in'] =>
    ({ level: 2, rung: HINT_LEADING, recent: [{ who: 'you', text: "I'm not sure how to move the left side when I see a repeat." }], code: 'def f(s):\n    left = 0\n', ...patch });

  it('keeps a rewording that stays within the rung', () => {
    const fitted = "Let's stay with that moment: when you see a character that's already in your window, what has to happen to the window?";
    expect(pickHint.parse(json({ text: fitted }), input())).toEqual({ text: fitted });
    // Quoting the candidate back is not allowed: the line is read by the cloud voice.
    const quoting = "You are not sure how to move the left side: when you see a character that's already in your window, what has to happen to the window?";
    expect(pickHint.parse(json({ text: quoting }), input())).toEqual({ text: HINT_LEADING });
  });

  it('never goes beyond the rung: a named technique, an extra step or code falls back to the rung', () => {
    for (const text of [
      "Think about a sliding window with a hash map: when you see a character that's already in your window, what has to happen?",
      "When you see a character that's already in your window, move left to last_seen[ch] + 1.",
      "Think about it this way: when you see a character that's already in your window, what has to happen to the window? Move the left edge past it.",
    ]) expect(pickHint.parse(json({ text }), input()).text).toBe(HINT_LEADING);
  });

  it('rule and prefilter: the rung itself; level 5 is always verbatim', () => {
    expect(pickHint.rule!(input())).toEqual({ text: HINT_LEADING });
    expect(pickHint.prefilter!(input())).toBeNull();
    expect(pickHint.prefilter!(input({ level: 5, rung: 'Keep a map from each character to its last index.' }))).toEqual({ text: 'Keep a map from each character to its last index.' });
    expect(pickHint.prefilter!(input({ recent: [], code: '' }))).toEqual({ text: HINT_LEADING });
  });

  it('prompt: includes the trimmed code and the rung', () => {
    const prompt = pickHint.buildPrompt(input());
    expect(prompt).toContain("Candidate's code so far:\ndef f(s):\n    left = 0");
    expect(prompt).toContain(JSON.stringify(HINT_LEADING));
  });
});

describe('polishEnglish', () => {
  const NOTHING = { said: null, better: null, why: null };
  const said = 'I will use a set to remember the chars I already see.';

  it('prefilter: too short gets nothing, a long hesitation gets a thinking-time phrase', () => {
    expect(polishEnglish.prefilter!({ utterance: 'Okay, got it.' })).toEqual(NOTHING);
    expect(polishEnglish.prefilter!({ utterance: said })).toBeNull();
    const silence = polishEnglish.prefilter!({ utterance: '(90 seconds of silence)' });
    expect(silence).toMatchObject({ said: '(90 seconds of silence)', why: 'buys thinking time' });
    expect(silence?.better).toMatch(/think/i);
    expect(polishEnglish.prefilter!({ utterance: 'um uh hmm so uh' })?.better).toMatch(/think|moment|second/i);
  });

  it('parse: "said" is always an exact piece of the utterance', () => {
    const out = polishEnglish.parse(json({ improve: true, said: 'the chars i already see', better: "the characters I've already seen", why: 'verb tense' }), { utterance: said });
    expect(out).toEqual({ said: 'the chars I already see', better: "the characters I've already seen", why: 'verb tense' });
    expect(said).toContain(out.said);
    // The model tidied the punctuation; we map it back onto the original words.
    const tidy = polishEnglish.parse(json({ improve: true, said: 'chars, I already see', better: "characters I've already seen", why: '' }), { utterance: said });
    expect(tidy).toEqual({ said: 'chars I already see', better: "characters I've already seen", why: null });
  });

  it('parse: nothing when it is fine, invented, unchanged or about accent', () => {
    // No hand-checked learner pattern in this one, so a rejected tip leaves nothing.
    const plain = 'I will use a set to remember the chars I have seen so far.';
    expect(polishEnglish.parse(json({ improve: false, said: '', better: '', why: '' }), { utterance: plain })).toEqual(NOTHING);
    expect(polishEnglish.parse(json({ improve: true, said: 'memorise the letters', better: 'remember the characters', why: 'word choice' }), { utterance: plain })).toEqual(NOTHING);
    expect(polishEnglish.parse(json({ improve: true, said: 'I have seen', better: 'I have seen.', why: 'x' }), { utterance: plain })).toEqual(NOTHING);
    expect(polishEnglish.parse(json({ improve: true, said: 'chars', better: 'pronounce it as "cars"', why: 'pronunciation' }), { utterance: plain })).toEqual(NOTHING);
    expect(polishEnglish.parse(json({ improve: true, said: 'chars', better: 'characters', why: 'your accent' }), { utterance: plain })).toEqual({ said: 'chars', better: 'characters', why: null });
  });

  it('parse: a hand-checked learner pattern survives a model that saw nothing or a weak tip', () => {
    const tense = { said: 'I already see', better: "I've already seen", why: 'verb tense' };
    expect(polishEnglish.parse(json({ improve: false, said: '', better: '', why: '' }), { utterance: said })).toEqual(tense);
    expect(polishEnglish.parse(json({ improve: true, said: 'I already see', better: 'I already see.', why: 'x' }), { utterance: said })).toEqual(tense);
  });

  it('tipProblem: quotes, digits for number words and dropped small words are not a tip', () => {
    const traced = 'Let me trace it with the example, at the second b the left pointer moves to two.';
    // Seen with real Gemini Nano: only quotes, a comma and "2" for "two" changed.
    expect(tipProblem(traced, 'the second b the left pointer moves to two', "the second 'b', the left pointer moves to 2")).not.toBeNull();
    expect(tipProblem(traced, 'moves to two', 'moves to "two"')).not.toBeNull();
    expect(tipProblem('so I put it in set and check', 'put it in set', 'put it in a set')).not.toBeNull();
    expect(tipProblem('if the number is more bigger than the max I update it', 'more bigger than', 'bigger than')).toBeNull();
  });

  it('parse: throws on output that is not an answer at all', () => {
    expect(() => polishEnglish.parse('Looks fine to me!', { utterance: said })).toThrow(BadOutputError);
    expect(() => polishEnglish.parse(json({ verdict: 'ok' }), { utterance: said })).toThrow(BadOutputError);
  });

  it('rule: a few common learner patterns, and nothing otherwise', () => {
    expect(polishEnglish.rule!({ utterance: said })).toEqual({ said: 'I already see', better: "I've already seen", why: 'verb tense' });
    expect(polishEnglish.rule!({ utterance: 'Okay, I think this version is O(n), because we only go one time.' })).toEqual({ said: 'one time', better: 'once', why: 'more natural' });
    expect(polishEnglish.rule!({ utterance: 'if it is more bigger than the best one I update it' })).toMatchObject({ said: 'more bigger', better: 'bigger' });
    expect(polishEnglish.rule!({ utterance: 'I think a sliding window works here because we need one pass.' })).toEqual(NOTHING);
    // "Twice faster" and "twice the size of" are not better English; "at one time" is fine as it is.
    expect(polishEnglish.rule!({ utterance: 'this version is two times faster than the first one' })).toEqual(NOTHING);
    expect(polishEnglish.rule!({ utterance: 'the map can grow to two times the size of the alphabet' })).toEqual(NOTHING);
    expect(polishEnglish.rule!({ utterance: 'we only keep one character at one time in the set' })).toEqual(NOTHING);
    expect(polishEnglish.rule!({ utterance: 'so we visit every character two times at most' })).toMatchObject({ said: 'two times', better: 'twice' });
    expect(polishEnglish.rule!({ utterance: '' })).toEqual(NOTHING);
  });
});

describe('howToSay', () => {
  const input = { english: 'the left boundary can only move right, cannot jump back', recent: [] };

  it('parse: one line to say plus at most two different alternatives', () => {
    const out = howToSay.parse(json({ say: 'The left edge only moves forward. It never jumps back.', alts: ['Or: Left never moves backwards.', 'The left edge only moves forward. It never jumps back.', '', 'Left only goes right.', 'One more.'] }), input);
    expect(out).toEqual({ say: 'The left edge only moves forward. It never jumps back.', alts: ['Left never moves backwards.', 'Left only goes right.'] });
    expect(howToSay.parse(json({ say: 'Left only moves forward.' }), input)).toEqual({ say: 'Left only moves forward.', alts: [] });
    expect(() => howToSay.parse(json({ say: '', alts: ['x'] }), input)).toThrow(BadOutputError);
  });

  it('rule: the translation, tidied; prefilter: nothing to do for empty input', () => {
    expect(howToSay.rule!(input)).toEqual({ say: 'The left boundary can only move right, cannot jump back.', alts: [] });
    expect(howToSay.prefilter!({ english: '   ', recent: [] })).toEqual({ say: '', alts: [] });
    expect(howToSay.prefilter!(input)).toBeNull();
  });
});

describe('pickFollowUp', () => {
  const input = (secLeft: number | null, followUps = FOLLOW_UPS): TaskIO['pickFollowUp']['in'] => ({ followUps, secLeft, summary: 'optimal solution' });

  it('parse: only an index from the list', () => {
    expect(pickFollowUp.parse(json({ index: 3 }), input(900))).toEqual({ index: 3 });
    expect(pickFollowUp.parse('{"index": "1"}', input(900))).toEqual({ index: 1 });
    expect(() => pickFollowUp.parse(json({ index: 9 }), input(900))).toThrow(BadOutputError);
    expect(() => pickFollowUp.parse(json({ index: 'first' }), input(900))).toThrow(BadOutputError);
  });

  it('rule: extends the solution with time in hand, asks a talk-through question when short on time', () => {
    expect(pickFollowUp.rule!(input(25 * 60))).toEqual({ index: 0 });
    expect(pickFollowUp.rule!(input(null))).toEqual({ index: 0 });
    expect(pickFollowUp.rule!(input(5 * 60))).toEqual({ index: 3 });
    expect(pickFollowUp.rule!(input(5 * 60, [{ index: 7, kind: 'something-new', ask: 'x' }, { index: 2, kind: 'variant', ask: 'y' }]))).toEqual({ index: 2 });
  });

  it('prefilter: nothing to choose with zero or one candidate', () => {
    expect(pickFollowUp.prefilter!(input(900, [FOLLOW_UPS[1]!]))).toEqual({ index: 1 });
    expect(pickFollowUp.prefilter!(input(900, []))).toEqual({ index: -1 });
    expect(pickFollowUp.prefilter!(input(900))).toBeNull();
  });
});
