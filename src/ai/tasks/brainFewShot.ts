// Practice turns for the device brain. Gemini Nano writes about 110 characters a second on the
// measured laptop, and left to itself it asks the candidate to repeat a question the notes answer
// (device-measurements, 2026-11-24). So its job is narrow: start from the supervisor's line (the
// brief's fallback) and fit it to the turn. The practice turns come from a DIFFERENT problem
// (longest substring without repeating characters), never from coin-change, so the evidence
// moments stay unseen. The cloud leg gets none: it does the open job well without.

import { DEVICE_KEYS } from './brainPrompt';

const PRACTICE = 'PRACTICE TURN (a different problem: the longest substring without repeating characters; its notes are below, not the interview notes above).';

interface Shot {
  user: string;
  out: { answers: boolean; approach: string; time: string; space: string; say: string; intent: string };
}

const NONE = { answers: false, approach: 'none', time: '', space: '' };

const CODE = [
  '  1| def length_of_longest_substring(s: str) -> int:',
  '  2|     seen = set()',
  '  3|     left = 0',
  '  4|     best = 0',
  '  5|     for right in range(len(s)):',
  '  6|         while s[right] in seen',
  '  7|             seen.remove(s[left])',
  '  8|         seen.add(s[right])',
  '  9|         best = max(best, right - left + 1)',
  ' 10|     return best',
].join('\n');

const line = (text: string): string => `YOUR LINE\nThe supervisor's line for this turn: "${text}"`;
const NO_LINE = 'YOUR LINE\nNo line is prepared: say "" unless the candidate spoke to you.';

const SHOTS: readonly Shot[] = [
  {
    user: `${PRACTICE}
Must reply: no. May speak: no.
THE TURN
Heard: "so I keep the left side here, and then the right side moves along the string, and"

${NO_LINE}`,
    out: { ...NONE, say: '', intent: 'none' },
  },
  {
    user: `${PRACTICE}
The turn speaks to you: yes. Must reply: yes. May speak: yes.
THE TURN
Heard: "okay so the string is like, how long can this ring be"

${line('The string has at most 100,000 characters, it holds English letters, digits, symbols and spaces, and it can be empty.')}`,
    out: { ...NONE, say: 'The string has at most 100,000 characters.', intent: 'answer' },
  },
  {
    user: `${PRACTICE}
The turn speaks to you: yes. Must reply: yes. May speak: yes.
RECENT
Interviewer: The string has at most 100,000 characters.
THE TURN
Heard: "okay, at most 100,000, and can it be, like, empty?"

${line('The string has at most 100,000 characters, it holds English letters, digits, symbols and spaces, and it can be empty.')}`,
    out: { ...NONE, say: 'Yes, it can be empty. Return 0 for an empty string.', intent: 'answer' },
  },
  {
    user: `${PRACTICE}
Approaches: window-set | sliding window with a set | optimal.
Your open question (approach): "Before you code, can you walk me through your approach?"
The turn answers your open question: yes. Must reply: yes. May speak: yes.
THE TURN
Heard: "So I move a right pointer, and when a letter repeats I move the left pointer past it, and I keep the letters of the window in a set. Yeah, that is my plan."

${line("Okay. What's the time and space complexity?")}`,
    out: { answers: true, approach: 'window-set', time: '', space: '', say: 'Okay, the window with a set makes sense. What would the time and space complexity be?', intent: 'askComplexity' },
  },
  {
    user: `${PRACTICE}
Your open question (complexity): "What would the time and space complexity be?"
The turn answers your open question: yes. Must reply: yes. May speak: yes.
THE TURN
Heard: "what do you mean, the complexity of what?"

${line('I mean: how does the running time grow with the length of the string, and how much extra memory do you use?')}`,
    out: { ...NONE, say: 'I mean: how does the running time grow with the length of the string, and how much extra memory do you use?', intent: 'rephraseLast' },
  },
  {
    user: `${PRACTICE}
FACTS
- Line 6 of the editor now: \`while s[right] in seen\`. Python stops at line 6: expected ':'.
CODE
${CODE}
The turn speaks to you: yes. Must reply: yes. May speak: yes.
THE TURN
Heard: "can you check the line sixth grammar"

${line("Line 6 is `while s[right] in seen`. Python stops at line 6: expected ':'. What does that line need?")}`,
    out: { ...NONE, say: "Line 6, `while s[right] in seen`, does not parse: Python says expected ':'. What does that line need?", intent: 'answerCode' },
  },
  {
    user: `${PRACTICE}
The turn speaks to you: yes. Must reply: yes. May speak: yes.
THE TURN
Heard: "Okay, I'm finished. You can look at my code, and I'll run it first."

${line('Sure, go ahead and run it.')}`,
    out: { ...NONE, say: 'Sure, go ahead and run it.', intent: 'ack' },
  },
  {
    user: `${PRACTICE}
Your open question (failingInput): "Let's try one input. What does your code return for s = \\"abba\\"?"
Failing test you asked about: s = "abba"; expected 2; their code crashes on it.
FACTS
- On s = "abba" (expected 2) line 7 \`seen.remove(s[left])\` raises KeyError: 'b'.
The turn answers your open question: yes. Must reply: yes. May speak: yes.
THE TURN
Heard: "it returns two, I think"

${line('On s = "abba", line 7 raises a KeyError. What is in `seen` at that point?')}`,
    out: { ...NONE, answers: true, say: 'On s = "abba", line 7 raises a KeyError before anything is returned. What is in `seen` at that point?', intent: 'probe' },
  },
];

/** The practice turns as Prompt API messages (user, then the model's JSON). */
export function brainFewShot(): LanguageModelMessage[] {
  return SHOTS.flatMap((shot): LanguageModelMessage[] => [
    { role: 'user', content: shot.user },
    // In the schema's key order, as the model must write it.
    { role: 'assistant', content: JSON.stringify(shot.out, [...DEVICE_KEYS]) },
  ]);
}

export const FEW_SHOT_COUNT = SHOTS.length;
