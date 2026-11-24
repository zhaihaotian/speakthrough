// Labelled cases for runEvals. The voice is a non-native speaker whose speech went through
// speech recognition: sometimes no punctuation, "O of n", "hash map". The first block of each set
// is the lines of the two scripted sessions in docs/walkthrough.html (STEPS_A and STEPS_B); the
// rest are our own. None of these sentences appears in a prompt as a few-shot example.

import type { ApproachQuality, PendingAsk, UtteranceCategory } from '@/contracts';

export interface UtteranceCase {
  utterance: string;
  /** Any of these categories counts as right; the first is the intended one. */
  expect: UtteranceCategory[];
  pending?: PendingAsk;
  /** The interviewer line the candidate is responding to, when there is one. */
  asked?: string;
  coding?: boolean;
  time?: string;
  space?: string;
  edgeIds?: string[];
}

const FOLLOW_UP_TWICE = "Let's extend it: what if each character may appear at most twice in the window?";
const FOLLOW_UP_STREAM = 'What if the string came in as a stream, too large to keep in memory?';
const SELF_ASSESS = "That's all I had. How do you think it went?";

export const UTTERANCE_CASES: UtteranceCase[] = [
  // ---- docs/walkthrough.html ----
  { utterance: 'Okay, so I need the longest stretch of the string where no character shows up twice', expect: ['thinking'] },
  { utterance: 'Can the string be empty? And is it case-sensitive?', expect: ['question'], edgeIds: ['empty'] },
  { utterance: 'Hmm… what if every character is the same?', expect: ['unsure'], edgeIds: ['all-same'] },
  {
    utterance: "I think a sliding window works. I keep the last index where each character appeared, and when I see a repeat, I move the left edge past it. That's O(n) time and O(k) space.",
    expect: ['approach'], time: 'O(n)', space: 'O(k)',
  },
  { utterance: 'I will use a hash map to remember the place of every char.', expect: ['thinking'], coding: true },
  { utterance: 'The left edge only moves forward, it never jumps back. Like in "abba".', expect: ['edgeCase'], coding: true, edgeIds: ['left-backwards'] },
  {
    utterance: 'Let me trace "abba". At the second b, left moves to 2. At the last a, its last index is 0, which is before left, so left stays. Best is 2. Good.',
    expect: ['tracing'], coding: true, edgeIds: ['left-backwards'],
  },
  { utterance: "I think I'm done.", expect: ['done'], coding: true },
  {
    utterance: "I'd keep a count for each character instead of the last index, and move the left edge while any count is above two. Still O(n).",
    expect: ['answer'], pending: 'followUp', asked: FOLLOW_UP_TWICE, time: 'O(n)',
  },
  { utterance: 'I think it went well. I explained my idea before coding and checked the tricky case.', expect: ['answer'], pending: 'selfAssess', asked: SELF_ASSESS },
  { utterance: "The simplest way is to try every starting point and extend it until a character repeats. That's O(n²).", expect: ['approach'], time: 'O(n^2)' },
  { utterance: 'Probably. Let me code the brute force first, then improve it.', expect: ['startCoding', 'approach'], pending: 'optimize', asked: 'That works. Can you do better?' },
  { utterance: 'I will use a set to remember the chars I already see.', expect: ['thinking'], coding: true },
  { utterance: 'As soon as I hit a repeated character, I stop extending to the right.', expect: ['thinking'], coding: true },
  { utterance: 'Let me run the examples. Both pass, and the empty string gives 0.', expect: ['thinking', 'tracing'], coding: true },
  { utterance: "I'm not sure how to move the left side when I see a repeat.", expect: ['answer', 'stuck'], pending: 'checkIn', asked: "Want to talk me through where you're stuck?", coding: true },
  { utterance: 'Sorry, could you say that more slowly?', expect: ['slower'], coding: true },
  { utterance: "Okay, I think this version is O(n), because we only go one time. I'm done.", expect: ['done'], coding: true, time: 'O(n)' },
  {
    utterance: 'At the second b, left jumps to 2. Then at the last a, left jumps back to 1. Oh, left moved backwards. It returns 3, but the answer is 2.',
    expect: ['answer', 'tracing'], pending: 'failingInput', asked: 'Let\'s try one input. What does your code return for "abba"?', coding: true,
  },
  { utterance: "I'll only move left forward, never back. I'm done.", expect: ['done'], coding: true },
  { utterance: 'O(k) for the map, where k is the number of distinct characters.', expect: ['answer', 'complexity'], pending: 'spaceComplexity', asked: 'Good. And the space complexity?', space: 'O(k)' },
  { utterance: 'For the stream, can I assume the characters are ASCII?', expect: ['question'], pending: 'followUp', asked: FOLLOW_UP_STREAM },
  { utterance: 'I got there in the end, but I needed one hint, and I missed "abba" at first.', expect: ['answer'], pending: 'selfAssess', asked: SELF_ASSESS },
  // ---- our own ----
  { utterance: 'could you repeat the question please', expect: ['repeat'] },
  { utterance: "sorry i didn't catch that", expect: ['repeat'] },
  { utterance: 'how much time do we have left', expect: ['timeAsk'], coding: true },
  { utterance: 'how do you say in english when two things are next to each other', expect: ['howToSay'] },
  { utterance: 'can you speak a little slower please', expect: ['slower'] },
  { utterance: 'i am stuck can you give me a hint', expect: ['stuck'], coding: true },
  { utterance: 'i have no idea how to make it faster', expect: ['stuck'], coding: true },
  { utterance: 'okay thank you', expect: ['smallTalk'] },
  { utterance: 'hi nice to meet you', expect: ['smallTalk'] },
  { utterance: 'the time complexity is o of n squared and the space is o of one', expect: ['complexity'], time: 'O(n^2)', space: 'O(1)' },
  { utterance: 'so this one runs in o of n log n time i think', expect: ['complexity'], time: 'O(n log n)' },
  { utterance: 'should i return the substring or only the length', expect: ['question'] },
  { utterance: 'does the string only have lowercase letters', expect: ['question'] },
  { utterance: 'i wonder if i need to handle spaces', expect: ['unsure', 'thinking'] },
  { utterance: 'let me start coding now', expect: ['startCoding'] },
  { utterance: 'can i start to write the code', expect: ['startCoding', 'question'] },
  { utterance: 'what about when the string has only one character', expect: ['edgeCase', 'unsure', 'question'], coding: true, edgeIds: ['single'] },
  { utterance: 'so if the input is a b c a then at the last a the window becomes b c a and the answer is three', expect: ['tracing'] },
  { utterance: 'now i update the best length with right minus left plus one', expect: ['thinking'], coding: true },
  { utterance: 'for i in range len s', expect: ['thinking'], coding: true },
  { utterance: 'okay that should be it', expect: ['done'], coding: true },
  { utterance: 'i would use two loops and check every substring with a set', expect: ['approach'] },
  { utterance: 'yes i think it is still o of n time', expect: ['answer', 'complexity'], pending: 'confirmComplexity', asked: 'You said O(n). Are you sure about that?', time: 'O(n)' },
  { utterance: "no i don't have any questions thank you", expect: ['answer', 'smallTalk'], pending: 'questions', asked: 'Thanks. Your report is ready. Do you have any questions for me?' },
  {
    utterance: 'i would test the empty string a single character and a string with all the same letters',
    expect: ['answer', 'edgeCase'], pending: 'otherCases', asked: "Any other cases you'd test?", edgeIds: ['empty', 'single'],
  },
  { utterance: 'um let me think about the edge cases', expect: ['thinking'] },
  // ---- added in wave 2: what the first real run got wrong ----
  { utterance: 'can we assume the string only has ascii characters', expect: ['question'] },
  { utterance: 'is the string always in lowercase', expect: ['question'] },
  { utterance: 'do i need to handle an empty string', expect: ['question'], edgeIds: ['empty'] },
  { utterance: 'are there any limits on the length', expect: ['question'] },
  { utterance: 'should i use a sliding window here', expect: ['question'] },
  { utterance: 'so basically the task is to find the longest piece with all different letters', expect: ['thinking'] },
  { utterance: 'in other words i return a number that is the length of that piece', expect: ['thinking'] },
  { utterance: 'i am adding a variable for the best length so far', expect: ['thinking'], coding: true },
  { utterance: 'okay so first i need a loop over the string', expect: ['thinking'], coding: true },
  { utterance: 'it is o of n', expect: ['answer', 'complexity'], pending: 'timeComplexity', asked: "What's the time complexity?", coding: true, time: 'O(n)' },
  { utterance: 'i think it went okay but i was slow at the start', expect: ['answer'], pending: 'selfAssess', asked: SELF_ASSESS, coding: true },
  { utterance: 'um let me think for a second', expect: ['thinking'], pending: 'followUp', asked: FOLLOW_UP_STREAM, coding: true },
  { utterance: 'yes i am sure', expect: ['answer'], pending: 'confirmComplexity', asked: 'You said O(n). Are you sure about that?', coding: true },
  { utterance: 'i would use the same idea but with a counter per character', expect: ['answer'], pending: 'followUp', asked: FOLLOW_UP_TWICE, coding: true },
  // ---- v0.3 layer-1 categories (the cue prefilter alone decides them) ----
  { utterance: 'Is that okay?', expect: ['checkIdea'] },
  { utterance: 'so I keep the letters of the window in a set and move left when one repeats does that make sense', expect: ['checkIdea'] },
  { utterance: 'what do you mean by that', expect: ['clarifyLast'], pending: 'complexity', asked: "What's the time and space complexity?" },
  { utterance: 'sorry what', expect: ['clarifyLast'] },
  { utterance: "okay I think I'm done but let me run it first", expect: ['willRun'], coding: true },
  { utterance: 'can you check line seven for me', expect: ['codeQuestion'], coding: true },
  { utterance: 'why does it crash', expect: ['codeQuestion'], coding: true },
];

export interface ApproachCase {
  utterance: string;
  /** Acceptable ids; null = matches none of the known approaches. */
  ids: (string | null)[];
  quality: ApproachQuality[];
}

export const APPROACH_CASES: ApproachCase[] = [
  {
    utterance: 'I think a sliding window works. I keep the last index where each character appeared, and when I see a repeat, I move the left edge past it.',
    ids: ['window-last-seen'], quality: ['optimal'],
  },
  { utterance: 'The simplest way is to try every starting point and extend it until a character repeats.', ids: ['brute'], quality: ['brute'] },
  { utterance: 'i use a sliding window with a set and when i see a duplicate i remove characters from the left until it is gone', ids: ['window-set'], quality: ['optimal'] },
  { utterance: 'two nested loops for every start i go to the right until i see the same letter again', ids: ['brute'], quality: ['brute'] },
  { utterance: 'i keep a dictionary of the last position of each letter and jump the left pointer forward', ids: ['window-last-seen'], quality: ['optimal'] },
  { utterance: 'i check all substrings and for each one i see if the letters are unique', ids: ['brute'], quality: ['brute'] },
  { utterance: 'two pointers left and right and a hash set i shrink from the left when there is a repeat', ids: ['window-set'], quality: ['optimal'] },
  { utterance: 'i will sort the string first and then count the different letters', ids: [null], quality: ['wrong'] },
  { utterance: 'i just count how many distinct characters the whole string has and return that', ids: [null], quality: ['wrong'] },
  { utterance: 'maybe some kind of loop with a data structure i am not sure yet', ids: [null], quality: ['unclear'] },
  { utterance: 'i remember in a hash map where i saw each character the last time so i can move the start of the window right after it', ids: ['window-last-seen'], quality: ['optimal'] },
  { utterance: 'i grow the window to the right and whenever the new character is already inside i move the left side one by one and delete from the set', ids: ['window-set'], quality: ['optimal'] },
];

export interface ClarifyCase {
  question: string;
  /** The answer must match every one of these. */
  must: RegExp[];
  /** …and none of these. */
  mustNot?: RegExp[];
}

/** No clarification may hand over the approach, whoever brought the technique up. */
export const APPROACH_LEAK = /sliding window|two pointers|hash ?map|hash ?set|dictionary|last index|last seen|brute force|\bO\(/i;

/** What a deflection sounds like, and what a verdict on the candidate's idea sounds like. */
const DEFLECTED = /what do you think|walk me through|hear your|up to you/i;
const VERDICT = /\byes\b|\bno\b|good idea|right approach|would work|will work|that works|correct|suitable|go ahead|on the right track/i;

export const CLARIFY_CASES: ClarifyCase[] = [
  { question: 'Can the string be empty?', must: [/empty/i, /\b0\b|zero/i] },
  { question: 'is it case sensitive', must: [/case|uppercase|lowercase|different/i] },
  { question: 'how long can the string be', must: [/100,?000|hundred thousand/i] },
  { question: 'can the string have spaces or digits or only letters', must: [/space|digit|any|unicode|symbol/i] },
  { question: 'should i return the substring itself or just the length', must: [/length/i] },
  { question: 'does substring mean the characters have to be next to each other', must: [/contiguous|next to each other|consecutive|adjacent|yes/i] },
  { question: 'should i use a sliding window for this', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'will there be several threads calling this function at the same time', must: [/assume|up to you/i] },
  // ---- added in wave 2: a verdict on an idea must never come back ----
  { question: 'would a hash map work', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'is two pointers ok', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'am i on the right track', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'should i keep the last index of each character', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'is my approach correct', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'does it have to be o of n', must: [DEFLECTED], mustNot: [VERDICT] },
  // Moved here from the held-out set after the wave-2 review fixed the leak it exposed.
  { question: 'do you think i should sort the characters first', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'i was thinking of counting how often each letter shows up does that sound reasonable', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'can i use extra memory', must: [/up to you|assume|what do you think/i], mustNot: [VERDICT] },
  { question: 'do i need to handle uppercase and lowercase separately', must: [/case|uppercase|lowercase|different/i] },
];

export interface PolishCase {
  utterance: string;
  /** Should a tip come back? */
  improve: boolean;
  /** When a tip is expected: `said` must match this. */
  said?: RegExp;
  /** When a tip is expected: `better` must match this. */
  better?: RegExp;
  /** The whole input is a hesitation; the tip is a thinking-time phrase and `said` is all of it. */
  hesitation?: boolean;
}

export const POLISH_CASES: PolishCase[] = [
  { utterance: 'I will use a hash map to remember the place of every char.', improve: true, said: /place|char/i },
  { utterance: 'I will use a set to remember the chars I already see.', improve: true, said: /already see|chars/i },
  { utterance: 'Okay, I think this version is O(n), because we only go one time.', improve: true, said: /one time/i, better: /once/i },
  { utterance: 'if the new length is more bigger than the best one I need to update it', improve: true, said: /more bigger/i, better: /bigger|larger|greater/i },
  { utterance: '(90 seconds of silence)', improve: true, better: /think|moment|second/i, hesitation: true },
  { utterance: 'um uh hmm so uh', improve: true, better: /think|moment|second/i, hesitation: true },
  { utterance: 'I think a sliding window works here because we only need one pass.', improve: false },
  { utterance: 'Let me trace it with the example, at the second b the left pointer moves to two.', improve: false },
  // ---- added in wave 2: the two poor tips of the first real run ----
  {
    utterance: "I think a sliding window works. I keep the last index where each character appeared, and when I see a repeat, I move the left edge past it. That's O(n) time and O(k) space.",
    improve: false,
  },
  { utterance: 'Can the string be empty? And is it case-sensitive?', improve: false },
];

export interface HowToSayCase {
  /** The on-device translation of what the candidate said in Chinese. */
  english: string;
  must: RegExp[];
}

export const HOW_TO_SAY_CASES: HowToSayCase[] = [
  { english: 'The left boundary can only move to the right, it cannot jump back.', must: [/left/i, /forward|right|back/i] },
  { english: 'Once encountering a repeated character, stop expanding to the right.', must: [/repeat|duplicate|seen/i, /stop/i] },
  { english: 'I want to first write the violent solution and then optimize it.', must: [/brute[- ]force/i] },
  { english: 'This place needs to judge whether the subscript crosses the boundary of the array.', must: [/out of (?:bounds|range)|bounds|in range/i] },
];
