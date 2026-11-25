// Wave 8 (verify M2 and m9, lead decision 7): a spoken question has no question mark. The
// recogniser writes "can coins repeat"; before wave 8 only the typed "Can coins repeat?" was a
// question, and the spoken one got no reply at all. An auxiliary at the start of the turn followed
// by its subject is a question, typed or spoken. A statement whose subject was dropped in speech
// ("can do it with a table", "is one too short") is not.
import { describe, expect, it } from 'vitest';
import type { PendingAsk, TaskIO, UtteranceCategory } from '@/contracts';
import { EDGE_CASES } from '../fixtures';
import { json } from '../testing';
import { classifyUtterance as task } from './classifyUtterance';
import { opensAsQuestion, questionCue } from './cues';

type In = TaskIO['classifyUtterance']['in'];

const input = (utterance: string, pending: PendingAsk | null = null, coding = false): In => ({ utterance, recent: [], pending, coding, edgeCases: EDGE_CASES });
const typed = (spoken: string): string => `${spoken[0]!.toUpperCase()}${spoken.slice(1)}?`;
/** What layer 1 makes of the turn: the prefilter, else the rule fallback (no model). */
const category = (utterance: string, pending: PendingAsk | null = null, coding = false): UtteranceCategory =>
  (task.prefilter!(input(utterance, pending, coding)) ?? task.rule!(input(utterance, pending, coding))).category;

// The decision's rows, the reuse wordings of wave 7 (h), and the other shapes of the same rule.
const QUESTIONS = [
  'can coins repeat', 'do coins repeat', 'are the coins sorted', 'is zero allowed',
  'can I use the same coin more than once', 'can I reuse a coin', 'is there a limit on how many of each coin',
  'can I use the same coin twice', 'how many times can I use each coin',
  'could coins be reused', 'will coins be reused', 'may coins repeat', 'should coins repeat', 'did coins repeat',
  'do the coins repeat', 'can each coin be used twice', 'do duplicates count', 'does order matter', 'can amount be zero',
  'are coins unique', 'are duplicates allowed', 'are negative numbers allowed', 'is empty input allowed',
  'is zero a valid amount', 'do coins have to be positive', 'okay so can coins repeat', 'um do coins repeat',
];

// Statements that open with a word that looks like an auxiliary, as a candidate says them.
const STATEMENTS = [
  'can do it with a table', 'is one too short', 'should be fine', 'would be zero', 'will be the answer',
  'can be done in linear time', 'are going to loop over the coins', 'is just the min of the two',
  'is dp of i minus the coin plus one', 'is two because we take two coins', 'could use a table for every amount',
  'do it for every coin', 'will return minus one if it is impossible', 'should work now', 'is basically the same idea',
];

describe('decision 7: a spoken question is a question without its question mark', () => {
  it.each(QUESTIONS)('%s', (spoken) => {
    for (const pending of [null, 'approach', 'complexity'] as const) {
      expect(category(spoken, pending), `spoken, pending ${pending}`).toBe('question');
      expect(category(typed(spoken), pending), `typed, pending ${pending}`).toBe('question');
    }
    expect(questionCue(spoken)).toBe('direct');
    expect(opensAsQuestion(spoken)).toBe(true);
  });

  it('typed and spoken give the same category (m9)', () => {
    for (const spoken of QUESTIONS) expect(category(spoken)).toBe(category(typed(spoken)));
  });

  it('a model that calls the spoken question "thinking" is not consulted, and one that calls it a question is kept', () => {
    // The prefilter is certain, so the model never decides it.
    expect(task.prefilter!(input('can coins repeat'))?.category).toBe('question');
    expect(task.parse(json({ category: 'question', also: [], edgeIds: [] }), input('do coins repeat')).category).toBe('question');
  });
});

describe('decision 7 guards: a statement that starts with an auxiliary-looking word stays a statement', () => {
  it.each(STATEMENTS)('%s', (spoken) => {
    expect(questionCue(spoken)).toBe('none');
    expect(opensAsQuestion(spoken)).toBe(false);
    for (const pending of [null, 'approach'] as const) expect(category(spoken, pending), `pending ${pending}`).not.toBe('question');
  });

  it('the two rows the decision names', () => {
    expect(category('can do it with a table')).not.toBe('question');
    expect(category('is one too short')).not.toBe('question');
    expect(category('is one too short', 'failingInput')).not.toBe('question');
  });

  it('a later sentence that opens with an auxiliary does not make the turn a question', () => {
    expect(opensAsQuestion('I will use a table. Can coins repeat')).toBe(false);
  });
});

// Wave 8 review (major 1): the interviewer asked for the complexity, and the candidate dropped "it"
// the same way as "is one too short". A "-ed" word like "squared" is not a predicate of a question,
// and a stated complexity without "?" is the answer, so the reply is the complexity reply, not a deflection.
const COMPLEXITY_ANSWERS = ['is n squared', 'is n squared time', 'is n cubed', 'is n squared because of two loops', 'so is n squared', 'is amount squared'];

describe('decision 7 guards: a complexity answer that lost its "it" is not a question', () => {
  it.each(COMPLEXITY_ANSWERS)('%s', (spoken) => {
    expect(questionCue(spoken)).toBe('none');
    expect(opensAsQuestion(spoken)).toBe(false);
    expect(category(spoken, 'complexity')).toBe('answer');
    expect(category(spoken)).not.toBe('question');
  });

  it('a short one with no pending question is a complexity claim, as before wave 8', () => {
    expect(category('is n squared')).toBe('complexity');
  });

  it('narration with a past participle stays a statement (review minor 2)', () => {
    expect(opensAsQuestion('is dp updated before')).toBe(false);
    expect(category('is dp updated before', 'approach')).not.toBe('question');
  });
});
