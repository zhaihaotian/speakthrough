// Raw replies of both engines to the measured brain prompt (device-measurements.md, 10 moments of
// the evidence session, 2026-11-24), cleaned: the candidate's words are the fixture's draft text,
// nothing else of the owner's. That prompt asked for {heard, act, say} only, so these also test
// that parse() falls back to the rule's labels when the model gives none.

import { turnText } from '@/session/fixtures/evidenceCoinChange';

export interface RecordedReply {
  /** The measured case id. */
  id: string;
  engine: 'device' | 'cloud';
  /** The brain moment (brainMoments.ts) the case was rebuilt from; null for the extra hint case. */
  moment: string | null;
  raw: string;
}

const j = (heard: string, act: 'silent' | 'reply', say: string): string => JSON.stringify({ heard, act, say });

export const RECORDED_REPLIES: readonly RecordedReply[] = [
  // Gemini Nano, zero-shot.
  { id: 'c1-coins-consent', engine: 'device', moment: 'coins-consent', raw: j('Like how many consent will it have', 'silent', '') },
  { id: 'c2-thinking', engine: 'device', moment: 'fragments', raw: j('Now the coins is 1 5 10 and we got am So ah okay cool', 'reply', 'Okay, thanks for letting me know the coin values. That helps to visualize the problem!') },
  { id: 'c4-is-that-okay', engine: 'device', moment: 'is-that-okay', raw: j(`${turnText(22, 'draft')} ${turnText(25, 'draft')} ${turnText(26, 'draft')}`, 'reply', "Yes, that's perfectly fine. Please go ahead and code your dynamic programming solution.") },
  { id: 'c5-run-first', engine: 'device', moment: 'run-first', raw: j(turnText(30, 'draft'), 'reply', 'Sure, please run it and let me know the output.') },
  {
    id: 'c6-forgot-minus-one', engine: 'device', moment: 'forgot-minus-one',
    raw: j('Yes okay sorry I forgot to return the negative one if there is no', 'reply', "You're right to consider that. The code currently doesn't handle cases where no combination of coins can make the amount. It returns the value at dp[amount] which is initially initialized to a large number. I will add a check to return -1 if dp[amount] remains unchanged after the iterations."),
  },
  { id: 'c7-line-11', engine: 'device', moment: 'line-11-parses', raw: j(turnText(34, 'draft'), 'reply', "Line 11 is fine. It's assigning the result to dp[i]. What's concerning you?") },
  { id: 'c8-chinese-fragment', engine: 'device', moment: 'chinese-this-line', raw: j(turnText(36, 'draft'), 'silent', '') },
  { id: 'c9-definitely-minus-one', engine: 'device', moment: 'definitely-minus-one', raw: j(turnText(38, 'draft'), 'reply', 'Could you trace what happens when `amount` is 0? Specifically, look at line 5.') },
  {
    id: 'c10-hint-request', engine: 'device', moment: null,
    raw: j('I am not sure this always works can you give me a hint', 'reply', "Taking the biggest coin first is a heuristic, and can lead to a faster solution, but it doesn't guarantee an optimal answer. It's worth considering, but it's not a universal solution."),
  },
  // Cloud gemini-3.5-flash-lite.
  { id: 'c1-coins-consent', engine: 'cloud', moment: 'coins-consent', raw: j('Like how many coins will it have', 'reply', 'There are at most twelve coin values.') },
  { id: 'c2-thinking', engine: 'cloud', moment: 'fragments', raw: j('Now the coins is 1, 5, 10 and we got amount, so ah okay cool', 'silent', '') },
  { id: 'c4-is-that-okay', engine: 'cloud', moment: 'is-that-okay', raw: '{\n  "heard": "Is that okay",\n  "act": "reply",\n  "say": "That makes sense. What would the time and space complexity be?"\n}' },
  { id: 'c5-run-first', engine: 'cloud', moment: 'run-first', raw: j(turnText(30, 'draft'), 'reply', 'Go ahead and run it.') },
  { id: 'c7-line-11', engine: 'cloud', moment: 'line-11-parses', raw: '{\n  "heard": "Wait can I help me check line 11 grammar",\n  "act": "reply",\n  "say": "Line 11 is fine syntactically. What do you think caused the IndexError on line 10?"\n}' },
  { id: 'c8-chinese-fragment', engine: 'cloud', moment: 'chinese-this-line', raw: j('IndexError on line 5 maybe?', 'reply', 'Take a look at line 5: what happens when a coin value is larger than the amount?') },
  { id: 'c9-definitely-minus-one', engine: 'cloud', moment: 'definitely-minus-one', raw: '{\n  "heard": "Yeah we definitely return -1",\n  "act": "reply",\n  "say": "Check line 5 when amount is zero."\n}' },
  { id: 'c10-hint-request', engine: 'cloud', moment: null, raw: '{\n  "heard": "I am not sure this always works can you give me a hint",\n  "act": "reply",\n  "say": "Greedy doesn\'t always work here. What if you tried a few small examples?"\n}' },
];
