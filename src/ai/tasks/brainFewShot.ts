// Practice turns for the device brain (Gemini Nano zero-shot was 4-5/10 on the evidence; its weak
// spots were chatting during thinking aloud, role confusion and misreading lines). They come from a
// DIFFERENT problem (longest substring without repeating characters), never from coin-change, so
// the evidence moments stay unseen. The cloud leg gets none: it does the open job well without.

import { BRAIN_KEYS } from './brainPrompt';

const PRACTICE = 'PRACTICE TURN (a different problem: the longest substring without repeating characters; its notes are below, not the interview notes above).';

interface Shot {
  user: string;
  out: {
    heard: string; kind: string; also: string[]; answersPending: boolean; approachId: string; approachQuality: string; time: string; space: string;
    edgeIds: string[]; answerValue: string; lineRefs: number[]; act: 'silent' | 'reply'; say: string; intent: string;
  };
}

const NONE = { also: [], answersPending: false, approachId: 'none', approachQuality: 'unclear', time: '', space: '', edgeIds: [], answerValue: '', lineRefs: [] };

const CODE = [
  '  1| def length_of_longest_substring(s: str) -> int:',
  '  2|     seen = set()',
  '  3|     left = 0',
  '  4|     best = 0',
  '  5|     for right in range(len(s)):',
  '  6|         while s[right] in seen',
  '  7|             seen.remove(s[left])',
  '  8|             left += 1',
  '  9|         seen.add(s[right])',
  ' 10|         best = max(best, right - left + 1)',
  ' 11|     return best',
].join('\n');

const SHOTS: readonly Shot[] = [
  {
    user: `${PRACTICE}
Must reply: no. May speak: no. Next goal: none. Fallback line (silent): (silent)
THE TURN
Draft (speech recognition): "so I keep the left side here and then the right side moves along the string and"
Heard: "so I keep the left side here, and then the right side moves along the string, and"`,
    out: { ...NONE, heard: 'so I keep the left side here, and then the right side moves along the string, and', kind: 'thinking', act: 'silent', say: '', intent: 'none' },
  },
  {
    user: `${PRACTICE}
Facts you may tell when asked: The string has at most 100,000 characters. / The string can be empty. Return 0 for an empty string.
The turn speaks to you: yes. Must reply: yes. May speak: yes. Fallback line (answer): "The string has at most 100,000 characters."
THE TURN
Draft (speech recognition): "how long can this ring be"
Heard: "how long can this ring be"`,
    out: { ...NONE, heard: 'How long can this string be?', kind: 'question', act: 'reply', say: 'The string has at most 100,000 characters.', intent: 'answer' },
  },
  {
    user: `${PRACTICE}
Approaches: window-set | sliding window with a set | optimal.
Checklist covered: approach. Missing: complexity, verify, edgeCases. Next goal: Ask for the time and space complexity.
The turn speaks to you: yes. Must reply: yes. May speak: yes. Fallback line (react): "Okay. What's the time and space complexity?"
RECENT
Candidate: I move a right pointer, and when a letter repeats I move the left pointer past it and keep the letters of the window in a set.
THE TURN
Draft (speech recognition): "is that okay"
Heard: "Is that okay?"`,
    out: { ...NONE, heard: 'Is that okay?', kind: 'checkIdea', act: 'reply', say: 'That makes sense. What would the time and space complexity be?', intent: 'confirm' },
  },
  {
    user: `${PRACTICE}
FACTS
- Line 6 of the editor now: \`while s[right] in seen\`. Python stops at line 6: expected ':'.
CODE
${CODE}
The turn speaks to you: yes. Must reply: yes. May speak: yes. Fallback line (answerCode): "Python stops at line 6: expected ':'."
THE TURN
Draft (speech recognition): "can you check the line sixth grammar"
Heard: "can you check the line sixth grammar"`,
    out: { ...NONE, heard: 'Can you check the syntax on line 6?', kind: 'codeQuestion', lineRefs: [6], act: 'reply', say: "Line 6, `while s[right] in seen`, does not parse: Python says expected ':'. What does that line need?", intent: 'answerCode' },
  },
  {
    user: `${PRACTICE}
The turn speaks to you: yes. Must reply: yes. May speak: yes. Fallback line (ack): "Sure, go ahead and run it."
THE TURN
Draft (speech recognition): "okay I'm finished I'll run it first"
Heard: "Okay, I'm finished. I'll run it first."`,
    out: { ...NONE, heard: "Okay, I'm finished. I'll run it first.", kind: 'willRun', act: 'reply', say: 'Sure, go ahead and run it.', intent: 'ack' },
  },
  {
    user: `${PRACTICE}
Your open question (failingInput): "Let's try one input. What does your code return for s = \\"abba\\"?"
Failing test you asked about: s = "abba"; expected 2; their code crashes on it.
FACTS
- On s = "abba" (expected 2) line 7 \`seen.remove(s[left])\` raises KeyError: 'b'.
The turn answers your open question: yes. Must reply: yes. May speak: yes. Fallback line (probe): "On s = \\"abba\\", line 7 raises a KeyError. What is in seen at that point?"
THE TURN
Draft (speech recognition): "it returns to"
Heard: "it returns to"`,
    out: { ...NONE, heard: 'It returns two.', kind: 'answer', answersPending: true, answerValue: '2', lineRefs: [], act: 'reply', say: 'On s = "abba", line 7 raises a KeyError before anything is returned. What is in seen at that point?', intent: 'probe' },
  },
];

/** The practice turns as Prompt API messages (user, then the model's JSON). */
export function brainFewShot(): LanguageModelMessage[] {
  return SHOTS.flatMap((shot): LanguageModelMessage[] => [
    { role: 'user', content: shot.user },
    // In the schema's key order, as the model must write it.
    { role: 'assistant', content: JSON.stringify(shot.out, [...BRAIN_KEYS]) },
  ]);
}

export const FEW_SHOT_COUNT = SHOTS.length;
