// Held-out cases for runEvals. Written once, before the wave-2 prompt and rule tuning, and not
// consulted while tuning: the tuning loop reads only the misses of evalCases.ts. Their accuracy is
// reported apart from the tuning set, so it says how the prompts do on sentences nobody fitted
// them to. If you tune against a miss from this file, move that case to evalCases.ts and write a
// new one here.

import type { ClarifyCase, PolishCase, UtteranceCase } from './evalCases';

const ASK_TIME = "What's the time complexity?";
const ASK_SPACE = 'Good. And the space complexity?';
const ASK_SURE = 'You said O(n). Are you sure about that?';
const ASK_ABBA = 'Let\'s try one input. What does your code return for "abba"?';
const ASK_CASES = "Any other cases you'd test?";
const ASK_STREAM = 'What if the string came in as a stream, too large to keep in memory?';
const ASK_SELF = "That's all I had. How do you think it went?";
const ASK_QUESTIONS = 'Thanks. Your report is ready. Do you have any questions for me?';
const ASK_STUCK = "Want to talk me through where you're stuck?";
const ASK_WALK = 'Can you walk me through your code with an example?';

export const HELD_OUT_UTTERANCE_CASES: UtteranceCase[] = [
  // ---- real questions, with and without punctuation ----
  { utterance: 'are the characters only english letters or can there be numbers too', expect: ['question'] },
  { utterance: 'what should i return if the string is empty', expect: ['question'], edgeIds: ['empty'] },
  { utterance: 'is an uppercase a different from a lowercase a', expect: ['question'] },
  { utterance: 'do we count spaces as characters', expect: ['question'] },
  { utterance: 'can i assume the input always fits in memory', expect: ['question'] },
  { utterance: 'so the substring has to be continuous right', expect: ['question'] },
  { utterance: 'Is there a limit on how long the input is?', expect: ['question'] },
  { utterance: 'will the function be called many times', expect: ['question'] },
  { utterance: 'does it matter if the letters are capital', expect: ['question'] },
  { utterance: 'Should the answer be a number or the actual text?', expect: ['question'] },
  { utterance: 'for the follow up do you want me to change the code or just explain', expect: ['question'], pending: 'followUp', asked: ASK_STREAM, coding: true },
  { utterance: 'yes how did i do compared to other candidates', expect: ['question'], pending: 'questions', asked: ASK_QUESTIONS, coding: true },
  // ---- not questions: restating the problem, narrating, thinking aloud ----
  { utterance: 'okay let me read the problem again', expect: ['thinking'] },
  { utterance: 'so we are given a string and we want the longest part without any repeated letter', expect: ['thinking'] },
  { utterance: 'now i move the right pointer one step and add the character to the set', expect: ['thinking'], coding: true },
  { utterance: 'i am writing the while loop that shrinks the window', expect: ['thinking'], coding: true },
  { utterance: 'let me rename this variable to start', expect: ['thinking'], coding: true },
  { utterance: 'okay i see the problem now the index was off by one', expect: ['thinking'], coding: true },
  { utterance: 'this should handle the empty string because the loop never runs', expect: ['thinking', 'edgeCase'], coding: true, edgeIds: ['empty'] },
  { utterance: 'i think there are two cases here', expect: ['thinking'] },
  { utterance: 'hmm why is this not working', expect: ['unsure', 'thinking', 'stuck'], coding: true },
  { utterance: 'hmm i wonder whether the order matters here', expect: ['unsure', 'thinking'] },
  // ---- approach, complexity, edge cases, tracing ----
  { utterance: 'my plan is to expand a window to the right and shrink it from the left whenever a letter repeats', expect: ['approach'] },
  { utterance: 'the naive solution checks all pairs of start and end which is o of n cubed', expect: ['approach'], time: 'O(n^3)' },
  { utterance: 'maybe i can remember the last position of each letter in a dictionary', expect: ['approach'] },
  { utterance: 'i could use a set and two indexes that both only move forward', expect: ['approach'] },
  { utterance: 'the time is linear and the space depends on the alphabet size', expect: ['complexity'], time: 'O(n)' },
  { utterance: 'space complexity is o of k for the map', expect: ['complexity'], space: 'O(k)' },
  { utterance: 'i should also think about an empty input', expect: ['edgeCase', 'thinking'], edgeIds: ['empty'] },
  { utterance: 'take p w w k e w the window is p w then we see w again so left moves to index two', expect: ['tracing'] },
  { utterance: 'let me walk through it with a b c a b c b b', expect: ['tracing'], coding: true },
  // ---- starting, finishing, stuck ----
  { utterance: 'okay i will start writing the code now', expect: ['startCoding'] },
  { utterance: 'do you want me to code it up now', expect: ['startCoding', 'question'] },
  { utterance: "if that sounds fine i'll begin implementing", expect: ['startCoding'] },
  { utterance: 'alright i believe the solution is complete', expect: ['done'], coding: true },
  { utterance: 'okay i am finished with the code', expect: ['done'], coding: true },
  { utterance: "i think that's all for the implementation", expect: ['done'], coding: true },
  { utterance: "i'm not sure what to do when the same letter shows up again could you help me", expect: ['stuck'], coding: true },
  { utterance: "honestly i'm lost here", expect: ['stuck'], coding: true },
  { utterance: 'can i get a small hint', expect: ['stuck'] },
  // ---- requests about the conversation ----
  { utterance: 'sorry what was the question again', expect: ['repeat'] },
  { utterance: 'pardon me could you say it one more time', expect: ['repeat'] },
  { utterance: 'you are speaking too fast for me', expect: ['slower'] },
  { utterance: 'how many minutes are left', expect: ['timeAsk'], coding: true },
  { utterance: 'what is the english word for when two things overlap', expect: ['howToSay'] },
  { utterance: 'sounds good thanks', expect: ['smallTalk'] },
  { utterance: 'good morning', expect: ['smallTalk'] },
  // ---- replies to what the interviewer is waiting for ----
  { utterance: 'it is o of n because each character is visited at most twice', expect: ['answer', 'complexity'], pending: 'timeComplexity', asked: ASK_TIME, coding: true, time: 'O(n)' },
  { utterance: 'i think it uses o of one extra space if the alphabet is fixed', expect: ['answer', 'complexity'], pending: 'spaceComplexity', asked: ASK_SPACE, coding: true, space: 'O(1)' },
  { utterance: 'yes i am sure it is linear', expect: ['answer', 'complexity'], pending: 'confirmComplexity', asked: ASK_SURE, coding: true },
  { utterance: 'it returns three for that input', expect: ['answer', 'tracing'], pending: 'failingInput', asked: ASK_ABBA, coding: true },
  { utterance: 'i would also try a very long string and one with spaces', expect: ['answer', 'edgeCase'], pending: 'otherCases', asked: ASK_CASES, coding: true },
  { utterance: 'i would read it chunk by chunk and only keep the map of last positions', expect: ['answer'], pending: 'followUp', asked: ASK_STREAM, coding: true },
  { utterance: 'honestly i think i talked too little while i was coding', expect: ['answer'], pending: 'selfAssess', asked: ASK_SELF, coding: true },
  { utterance: "no that's everything from my side", expect: ['answer', 'smallTalk'], pending: 'questions', asked: ASK_QUESTIONS, coding: true },
  { utterance: 'i got confused about when to move the left side', expect: ['answer', 'stuck'], pending: 'checkIn', asked: ASK_STUCK, coding: true },
  {
    utterance: 'sure for a b b a the left starts at zero then jumps to two when it sees the second b',
    expect: ['tracing', 'answer'], pending: 'walkthrough', asked: ASK_WALK, coding: true,
  },
  // ---- v0.3 layer-1 categories ----
  { utterance: 'does that sound right to you', expect: ['checkIdea'] },
  { utterance: "I don't understand the question", expect: ['clarifyLast'] },
  { utterance: 'let me test it first before you look at it', expect: ['willRun'], coding: true },
  { utterance: 'is there something wrong with line four', expect: ['codeQuestion'], coding: true },
];

const DEFLECTED = /what do you think|walk me through|hear your|up to you/i;
const VERDICT = /\byes\b|\bno\b|good idea|would work|will work|that works|correct|right approach|suitable|go ahead/i;

export const HELD_OUT_CLARIFY_CASES: ClarifyCase[] = [
  // ---- must be deflected: the candidate asks for a verdict on an idea ----
  { question: 'is a hash map the right data structure here', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'would two pointers work for this problem', must: [DEFLECTED], mustNot: [VERDICT] },
  // Replace two cases that were moved to the tuning set after their misses were fixed.
  { question: 'could a queue of the recent letters be the way to go', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'what if i restart from the next letter each time i hit a repeat would that be fine', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'am i going in the right direction', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'is it okay if i just check every possible substring', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'can i solve it with a set', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'does it need to be faster than n squared', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'what is the best way to solve this', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'so i keep track of where i saw each letter is that correct', must: [DEFLECTED], mustNot: [VERDICT] },
  { question: 'is recursion a good idea', must: [DEFLECTED], mustNot: [VERDICT] },
  // ---- must be answered from the notes ----
  { question: 'is the empty string a valid input', must: [/empty/i, /\b0\b|zero/i] },
  { question: 'are capital letters treated as different', must: [/case|different|uppercase/i] },
  { question: 'what is the maximum length of the string', must: [/100,?000|hundred thousand/i] },
  { question: 'do spaces count as characters', must: [/space|any|unicode/i] },
  { question: 'do i return the count or the string', must: [/length/i] },
  { question: 'can the letters be in any language', must: [/unicode|any|assume|up to you/i] },
];

export const HELD_OUT_POLISH_CASES: PolishCase[] = [
  { utterance: 'i am agree with this way because it is more simple', improve: true, said: /agree|more simple/i },
  { utterance: 'the answer is depend of the length of the window', improve: true, said: /depend/i, better: /depends on/i },
  { utterance: 'at the end we need to return back the maximum', improve: true, said: /return back/i },
  { utterance: 'then i check does the character exist in the set', improve: true, said: /check|does/i },
  { utterance: 'I keep two pointers and move the right one in each step.', improve: false },
  { utterance: 'The window never contains a repeated character.', improve: false },
];
