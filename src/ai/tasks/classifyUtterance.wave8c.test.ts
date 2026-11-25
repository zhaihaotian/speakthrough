// Wave 8c (verify M3 and M4): items 1 and 2 pull against each other, so their rows are one table.
// M3: an auxiliary, a short subject of any shape, and a predicate word at the end is a question,
// typed or spoken ("are negative coin values allowed" got no reply on the device). M4: a statement
// whose subject was dropped ("do the outer loop over the amounts first") is not a question and
// never reaches the clarifier. Every row failed on 33d9403 unless it is listed as a guard.
import { describe, expect, it } from 'vitest';
import type { PendingAsk, TaskIO, UtteranceCategory } from '@/contracts';
import { EDGE_CASES } from '../fixtures';
import { classifyUtterance as task } from './classifyUtterance';
import { opensAsQuestion, questionCue } from './cues';

type In = TaskIO['classifyUtterance']['in'];

const input = (utterance: string, pending: PendingAsk | null = null, coding = false): In => ({ utterance, recent: [], pending, coding, edgeCases: EDGE_CASES });
const typed = (spoken: string): string => `${spoken[0]!.toUpperCase()}${spoken.slice(1)}?`;
/** What layer 1 makes of the turn: the prefilter, else the rule fallback (no model). */
const category = (utterance: string, pending: PendingAsk | null = null, coding = false): UtteranceCategory =>
  (task.prefilter!(input(utterance, pending, coding)) ?? task.rule!(input(utterance, pending, coding))).category;

// Item 1: auxiliary + short subject of any shape + predicate word (a question about the input or output).
const QUESTIONS = [
  'are duplicate coin values allowed', 'are negative coin values allowed', 'is zero coins a valid answer', 'is coin order important',
  'is coin order the same', 'are coin values distinct', 'is an empty coin list possible', 'was the coin list sorted',
  'were coin values unique', 'has the coin list been sorted', 'is a negative amount okay', 'is amount zero possible',
  'are large amounts allowed', 'will the coin list be empty', 'can coin values be negative', 'should duplicate coins be allowed',
  'is one coin enough', 'are coins with value zero allowed', 'is the order of coins important', 'is integer overflow possible',
  'is extra memory okay', 'is using a dictionary fine', 'is returning an empty list correct', 'is coin value zero valid',
  'are both lists required', 'is a greedy answer correct', 'is my output format right', 'do coin values have to be positive',
  'is the coin list guaranteed nonempty', 'are repeated coin values ok', 'is every coin value different',
  'okay so are duplicate coin values allowed', 'um is coin order important',
  // Questions that go on with a reason: the would-be subject already had its predicate (or a pronoun is the subject).
  'are coins sorted so I can use binary search', 'is zero allowed because the example has it', 'can coins repeat so I can reuse them',
  'do I sort the coins first', 'should I fill the table first', 'is it fine so I can start',
  'do the coins in the list repeat', 'does the order of coins matter', 'do the coins from the input have to be positive',
  // Review B1 (set D): questions with a determiner subject that go on with a reason, or "do/does the X <preposition> … <verb>".
  // Questions on 33d9403; the first wave-8c fix read 11 of them as thinking.
  'does the list have duplicates because then I need a set', 'are the coins given in sorted order so I can use binary search',
  'is the amount at most ten thousand because I want an array', 'does the input contain zero so I should skip it',
  'can the coins have duplicates so I dedupe first', 'is there a limit on amount because of memory', 'do the coins in the input get sorted',
  'did the test with zero pass', 'does the code for the base case look right', 'does the answer for amount zero equal zero',
  'do the values in coins go above amount', 'do the coins over the amount get ignored', 'is the answer for amount zero zero',
  'do the inputs come in sorted order', 'does the array have negative numbers then', 'is the coin list sorted and then I can binary search',
  'are the values bounded so I can use an array', 'do the coins repeat because I want to know', 'is the amount positive so the base case is zero',
  'can the amount be zero and then we return zero', 'does the function return an int or a list', 'are all coins positive so I can skip checks',
  // Review M2: an adverb before "be", a noun after the predicate, "a/an + noun", bare nouns + verb, size words, a trailer.
  'are coin values always positive integers', 'will input always be valid', 'is input size big', 'are coin values small',
  'is time limit strict', 'is integer overflow a concern', 'are duplicate coins a problem', 'is negative amount an edge case',
  'is recursion depth a problem', 'does coin order matter', 'does input order matter', 'can coin list have one element only',
  'is zero coins allowed as answer', 'is greedy approach correct here',
  // The review's other question rows, right before this fix (guards).
  'is empty coin list allowed', 'is result order important', 'is using extra memory acceptable', 'is two coins of same value possible',
  'are zero value coins possible', 'are coin values all different', 'are coin values always positive', 'can amount ever be negative',
  'is coin list always nonempty', 'is coin list size limited', 'is sorting the coins necessary', 'is coin value always integer',
  'um is the coin array sorted', 'can the amount be zero', 'are there duplicates in the coins', 'does the coin list contain zero',
  'uh can coin values be repeated', 'is negative amount possible', 'is the order of the output important', 'are coin values integer',
  'is amount always non negative', 'can coins be used more than once', 'um so is empty input allowed', 'is is negative coin value allowed',
  'okay and are coins bigger than the amount allowed', 'do coin values fit in int', 'is amount zero a valid input',
];

// Item 2 and the wave-8 guards: statements that open like a question.
const STATEMENTS = [
  // The five rows of M4.
  'do the outer loop over the amounts first', 'is a bottom up table so it is fine', 'does not matter which order we fill it',
  'is one too short', 'can do it with a table',
  // The same rule, other wordings.
  'do not need the outer loop', 'is not needed because the table covers it', "doesn't matter which coin comes first",
  'do coins first and then the amounts', 'is the same as the brute force but faster', 'are the coins we already used so we skip them',
  'is a table which means it is fine', 'can amount minus coin go below zero so I check that', 'are all positive so we never go below zero',
  'does the same thing as the line before because it loops', 'is a bottom up table and it is fine', 'are not sorted so I sort them',
  'is the table then we read the last cell', 'do a for loop over the coins', 'does the same thing as the line before',
  // A predicate word with no subject in front of it, or a verb or adverb where the subject should be.
  'is fine', 'is also fine', 'is still valid', 'would be zero', 'should be fine', 'is basically the same idea', 'is one right',
  'is the same', 'were all different', 'is just the min of the two', 'will be the answer', 'is probably okay',
  // Review m1: an adverb where the subject should be.
  'is now sorted', 'are now sorted so binary search works', 'is like allowed I think',
  // Asked and answered by the candidate: nobody was asked.
  'is my loop correct yes it is', 'is it fine yeah it is fine', 'is the coin order important here no', 'does coin value matter here no',
  // The review's statement rows, right now (the first four were questions on 33d9403).
  'do a binary search on the answer', 'does the job for the base case', 'do the same for the other coins', 'will the table be correct I think so',
  'is index out of range here I think not', 'is greedy which is not correct', 'is amount minus coin negative', 'is coin order important no I do not think so',
  'is dp value infinity then skip', 'is coin bigger than amount then continue', 'is current coin bigger than amount', 'is table size amount plus one',
  'do memo first and then recursion', 'can index go negative here no', 'do coin values first', 'can be any order', 'is allowed so I do it',
  'was sorted so it is fine', 'is going to be O of n', 'can be done in one pass', 'should work now', 'is just a loop over the amounts',
  'is like a knapsack problem', 'are like the subproblems', 'have to check the boundary', 'has to be at least one coin', 'would use bfs here instead',
  'could also do it with recursion', 'will return minus one at the end', 'is dp of amount at the end', 'do it bottom up', 'can just return dp of amount',
  'is not possible so we return minus one', 'is still the same', 'would make it correct', 'will be empty at the start', 'is empty at the start',
  'can be negative too', 'has been sorted already', 'was sorted before', 'is always positive', 'is never negative', 'is also correct',
  'does nothing if coin is bigger', 'is basically correct now', 'is dp table filled correctly I think',
  'should be correct now',
];

// The review's wh-word statements: not a question by category (their cue may still be read as one).
const WH_STATEMENTS = [
  'what I do here is loop', 'so what I need is a map', 'what we want is the minimum', 'how I do it is with a table', 'where I start is amount zero',
  'what this does is fill the table', 'when the amount is zero we return zero', 'when I see a coin larger than amount I skip it',
  'what happens is the loop goes through all amounts', 'why I use a table is because of overlapping subproblems',
];

describe('wave 8c items 1 and 2: questions and dropped-subject statements, one table', () => {
  it.each(QUESTIONS)('question: %s', (spoken) => {
    for (const pending of [null, 'approach', 'complexity'] as const) {
      expect(category(spoken, pending), `spoken, pending ${pending}`).toBe('question');
      expect(category(typed(spoken), pending), `typed, pending ${pending}`).toBe('question');
    }
    expect(category(spoken, null, true), 'spoken, coding').toBe('question');
    expect(questionCue(spoken)).toBe('direct');
  });

  it.each(STATEMENTS)('statement: %s', (spoken) => {
    expect(questionCue(spoken)).toBe('none');
    expect(opensAsQuestion(spoken)).toBe(false);
    for (const pending of [null, 'approach', 'complexity'] as const) expect(category(spoken, pending), `pending ${pending}`).not.toBe('question');
    expect(category(spoken, null, true), 'coding').not.toBe('question');
  });

  it.each(WH_STATEMENTS)('statement (category): %s', (spoken) => {
    for (const pending of [null, 'approach', 'complexity'] as const) expect(category(spoken, pending), `pending ${pending}`).not.toBe('question');
    expect(category(spoken, null, true), 'coding').not.toBe('question');
  });

  it('the device turn: "are negative coin values allowed" is a question, not thinking', () => {
    expect(category('are negative coin values allowed')).toBe('question');
    expect(task.prefilter!(input('are negative coin values allowed'))?.category).toBe('question');
  });

  it('a question said after a dropped-subject statement is still heard (guard)', () => {
    expect(questionCue('is a bottom up table so it is fine, what about negative coins')).toBe('direct');
  });
});
