// Wave 12 labelled sets, generic wording (no sentence here is the owner's):
// - howToSay with the recogniser's Chinese holding a sound-alike error ("美剧" for "枚举" enumerate,
//   "便利" for "遍历" traverse): the model must recover the intended word (`meant`) and say it.
// - coachTurns: which turns get coaching, which are left alone, and what a better line must keep.

import type { TaskIO } from '@/contracts';

export interface HowToSayZhCase {
  zh: string;
  /** The machine translation of the misheard Chinese (it carries the same error). */
  english: string;
  problemTitle: string;
  vocabulary: string[];
  /** `meant` must contain this (the intended Chinese word). */
  meant: string;
  must: RegExp[];
  never?: RegExp[];
}

const CONTAINER = { problemTitle: 'Container With Most Water', vocabulary: ['two pointers', 'shorter line', 'every pair', 'width times height', 'move inward'] };
const SUBSTRING = { problemTitle: 'Longest Substring Without Repeating Characters', vocabulary: ['sliding window', 'hash set', 'left pointer', 'substring', 'enumerate'] };
const COINS = { problemTitle: 'Coin Change', vocabulary: ['dp table', 'amount', 'coins', 'minus one', 'subproblem'] };

export const HOW_TO_SAY_ZH_CASES: HowToSayZhCase[] = [
  { zh: '我们可以先美剧所有的子串', english: 'We can first American drama all the substrings', ...SUBSTRING, meant: '枚举', must: [/enumerat|every (?:possible )?substring|all (?:the |possible )*substrings|each substring|brute/i], never: [/drama|tv|show/i] },
  { zh: '然后从左到右便利一遍数组', english: 'Then convenience the array once from left to right', ...CONTAINER, meant: '遍历', must: [/travers|go through|iterate|walk through|scan|loop (?:over|through)|pass/i], never: [/convenien/i] },
  { zh: '我先没举每一对线', english: 'I first did not lift every pair of lines', ...CONTAINER, meant: '枚举', must: [/every pair|all (?:the )?pairs|each pair|enumerat|try/i], never: [/lift|did not|didn'?t/i] },
  { zh: '这里要判断下标是否月界', english: 'Here we need to judge whether the subscript is month boundary', ...COINS, meant: '越界', must: [/out of (?:bounds|range)|bounds|in range|valid index/i], never: [/month/i] },
  { zh: '时间复杂度应该是欧恩', english: 'The time complexity should be Ou En', ...CONTAINER, meant: 'O', must: [/O\(n\)|O of n|linear/i], never: [/\bou en\b/i] },
  { zh: '我觉得可以用哈希表存一下', english: 'I think I can use a hash table to save it', ...SUBSTRING, meant: '哈希', must: [/hash (?:map|table|set)|dictionary|set/i, /store|keep|save|track|remember|put/i] },
];

export interface CoachExpect {
  id: string;
  /** false: the turn is fine or too short and must be left out. */
  coach: boolean;
  /** The better line must match each (it keeps their idea and their technical words). */
  better?: RegExp[];
}

export interface CoachCase {
  input: TaskIO['coachTurns']['in'];
  expect: CoachExpect[];
}

export const COACH_CASES: CoachCase[] = [
  {
    input: {
      problemTitle: 'Longest Substring Without Repeating Characters',
      turns: [
        { id: 'a1', text: 'so I will use the set for remember the character I already see before', before: 'How would you approach it?' },
        { id: 'a2', text: 'Okay.', before: 'Sounds good. Go ahead and code it.' },
        { id: 'a3', text: 'the time complexity is O n because we only go through the string one times', before: "What's the time complexity?" },
      ],
    },
    expect: [
      { id: 'a1', coach: true, better: [/\bset\b/i, /seen|saw|already/i] },
      { id: 'a2', coach: false },
      { id: 'a3', coach: true, better: [/O\(n\)|O of n|linear/i, /once|single pass|one pass/i] },
    ],
  },
  {
    input: {
      problemTitle: 'Coin Change',
      turns: [
        { id: 'b1', text: 'Can you repeat the question, please?', before: 'What does your code return when the amount is zero?' },
        { id: 'b2', text: 'I think it should be return minus one when it is not possible to make the amount', before: 'What if no combination of coins works?' },
        { id: 'b3', text: 'we can sort the coins first is make it more fast I think', before: 'Can you do better?' },
      ],
    },
    expect: [
      { id: 'b1', coach: false },
      { id: 'b2', coach: true, better: [/-1|minus one|negative one/i, /return/i] },
      // Never judges the technical content: the idea (sorting) stays.
      { id: 'b3', coach: true, better: [/sort/i] },
    ],
  },
  {
    input: {
      problemTitle: 'Container With Most Water',
      turns: [
        { id: 'c1', text: 'the water is decided by the more short line multiply the distance', before: 'How much water does one pair hold?' },
        { id: 'c2', text: 'Okay, I will run the code now.', before: null },
        { id: 'c3', text: 'if we move the taller one the area cannot become more big because the width is smaller', before: 'Why move the shorter line?' },
      ],
    },
    expect: [
      { id: 'c1', coach: true, better: [/shorter/i, /distance|width|apart/i] },
      { id: 'c2', coach: false },
      { id: 'c3', coach: true, better: [/taller/i, /bigger|larger|grow|increase/i] },
    ],
  },
];
