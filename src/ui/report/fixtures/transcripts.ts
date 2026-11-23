// The two scripted sessions of docs/walkthrough.html (STEPS_A, STEPS_B) as transcript lines.
// Used by tests and demos only; nothing here is shown in a real session.

import type { AiSource, TranscriptLine } from '@/contracts';

export const CODE_BRUTE = `def length_of_longest_substring(s: str) -> int:
    best = 0
    for i in range(len(s)):
        seen = set()
        for j in range(i, len(s)):
            if s[j] in seen:
                break
            seen.add(s[j])
            best = max(best, j - i + 1)
    return best`;

export const CODE_BUGGY = `def length_of_longest_substring(s: str) -> int:
    last_seen = {}          # char -> last index
    best = 0
    left = 0
    for right, ch in enumerate(s):
        if ch in last_seen:
            left = last_seen[ch] + 1
        last_seen[ch] = right
        best = max(best, right - left + 1)
    return best`;

export const CODE_FULL = `def length_of_longest_substring(s: str) -> int:
    last_seen = {}          # char -> last index
    best = 0
    left = 0
    for right, ch in enumerate(s):
        if ch in last_seen and last_seen[ch] >= left:
            left = last_seen[ch] + 1
        last_seen[ch] = right
        best = max(best, right - left + 1)
    return best`;

/** "mm:ss" → seconds. */
export function at(stamp: string): number {
  const [m = '0', s = '0'] = stamp.split(':');
  return Number(m) * 60 + Number(s);
}

type Extra = Partial<Pick<TranscriptLine, 'hintLevel' | 'askChip' | 'typed'>>;

function builder(prefix: string) {
  let n = 0;
  const line = (who: TranscriptLine['who'], stamp: string, text: string, rest: Partial<TranscriptLine>): TranscriptLine => {
    n += 1;
    return {
      id: `${prefix}-${n}`, t: at(stamp), who, text, tag: null, source: null, latencyMs: null,
      hintLevel: null, askChip: false, typed: false, ...rest,
    };
  };
  return {
    you: (stamp: string, tag: string, text: string, extra: Extra = {}) => line('you', stamp, text, { tag, ...extra }),
    ivw: (stamp: string, source: AiSource | 'bank', latencyMs: number | null, text: string, extra: Extra = {}) =>
      line('interviewer', stamp, text, { source, latencyMs, ...extra }),
    sys: (stamp: string, text: string) => line('system', stamp, text, {}),
  };
}

function common(b: ReturnType<typeof builder>): TranscriptLine[] {
  return [
    b.ivw('00:05', 'bank', null, "Hi, thanks for joining. We have 45 minutes. Here's the problem: given a string, find the length of the longest substring with no repeating characters. Feel free to ask questions, and think out loud as you go."),
    b.you('00:40', 'thinking aloud', 'Okay, so I need the longest stretch of the string where no character shows up twice…'),
    b.you('01:05', 'question', 'Can the string be empty? And is it case-sensitive?'),
    b.ivw('01:08', 'on_device', 700, 'Yes, it can be empty. Return 0 in that case. And yes, uppercase and lowercase count as different characters.'),
    b.you('01:40', 'not sure it was a question', 'Hmm… what if every character is the same?', { askChip: true }),
  ];
}

function scenarioA(): TranscriptLine[] {
  const b = builder('a');
  return [
    ...common(b),
    b.you('02:40', 'approach · optimal', "I think a sliding window works. I keep the last index where each character appeared, and when I see a repeat, I move the left edge past it. That's O(n) time and O(k) space."),
    b.ivw('02:44', 'on_device', 500, 'Sounds good. Go ahead and code it.'),
    b.you('03:20', 'thinking aloud', 'I will use a hash map to remember the place of every char.'),
    b.you('05:10', 'edge case', 'The left edge only moves forward, it never jumps back. Like in "abba".'),
    b.you('07:00', 'tracing', 'Let me trace "abba". At the second b, left moves to 2. At the last a, its last index is 0, which is before left, so left stays. Best is 2. Good.'),
    b.you('07:40', 'done coding', "I think I'm done."),
    b.sys('07:41', "I'm done · hidden tests passed silently · code sent to the cloud for a complexity check"),
    b.ivw('07:45', 'cloud', 3000, "Nice, that's clean. Let's extend it: what if each character may appear at most twice in the window?"),
    b.you('09:30', 'follow-up', "I'd keep a count for each character instead of the last index, and move the left edge while any count is above two. Still O(n)."),
    b.ivw('09:34', 'on_device', 600, "Good. That's enough, you don't have to code it."),
    b.ivw('10:30', 'on_device', 400, "That's all I had. How do you think it went?"),
    b.you('10:40', 'self-assessment', 'I think it went well. I explained my idea before coding and checked the tricky case.'),
    b.ivw('10:44', 'on_device', 500, 'Thanks. Your report is ready. Do you have any questions for me?'),
  ];
}

function scenarioB(): TranscriptLine[] {
  const b = builder('b');
  return [
    ...common(b),
    b.you('03:00', 'approach · brute force', "The simplest way is to try every starting point and extend it until a character repeats. That's O(n²)."),
    b.ivw('03:04', 'on_device', 600, 'That works. Can you do better?'),
    b.you('03:12', 'approach', 'Probably. Let me code the brute force first, then improve it.'),
    b.ivw('03:15', 'on_device', 400, 'Sure, go ahead.'),
    b.you('03:40', 'thinking aloud', 'I will use a set to remember the chars I already see.'),
    b.you('04:20', 'thinking aloud', 'As soon as I hit a repeated character, I stop extending to the right.'),
    b.you('07:30', 'thinking aloud', 'Let me run the examples. Both pass, and the empty string gives 0.'),
    b.you('08:10', 'done coding', "I think I'm done."),
    b.sys('08:11', "I'm done · hidden tests ran silently in your browser"),
    b.ivw('08:14', 'on_device', 600, "It's correct. With up to 100,000 characters, how long would this take? Can you do better?"),
    b.sys('10:50', 'No talking or typing for 90 seconds'),
    b.ivw('10:52', 'on_device', 500, "Want to talk me through where you're stuck?"),
    b.you('10:58', 'thinking aloud', "I'm not sure how to move the left side when I see a repeat."),
    b.ivw('11:00', 'on_device', 600, "Think about it this way: when you see a character that's already in your window, what has to happen to the window?", { hintLevel: 1 }),
    b.you('11:20', 'repeat request', 'Sorry, could you say that more slowly?', { typed: true }),
    b.sys('11:21', 'Replaying at 0.8× speed'),
    b.you('15:30', 'done coding', "Okay, I think this version is O(n), because we only go one time. I'm done."),
    b.sys('15:31', "I'm done · hidden tests ran silently in your browser"),
    b.ivw('15:33', 'on_device', 500, 'Let\'s try one input. What does your code return for "abba"?'),
    b.you('15:50', 'tracing', 'At the second b, left jumps to 2. Then at the last a, left jumps back to 1. Oh, left moved backwards. It returns 3, but the answer is 2.'),
    b.you('17:30', 'fix', "I'll only move left forward, never back. I'm done."),
    b.sys('17:31', "I'm done · all hidden tests passed · code sent to the cloud for a complexity check"),
    b.ivw('17:33', 'on_device', 600, 'Good. And the space complexity?'),
    b.you('17:40', 'complexity', 'O(k) for the map, where k is the number of distinct characters.'),
    b.ivw('17:45', 'cloud', 3200, 'Right. Follow-up: what if the string came in as a stream, too large to keep in memory?'),
    b.you('19:00', 'question', 'For the stream, can I assume the characters are ASCII?'),
    b.ivw('19:02', 'on_device', 700, 'Yes, assume ASCII. How would that change your memory use?'),
    b.ivw('21:30', 'on_device', 400, "That's all I had. How do you think it went?"),
    b.you('21:40', 'self-assessment', 'I got there in the end, but I needed one hint, and I missed "abba" at first.'),
    b.ivw('21:46', 'on_device', 500, 'Thanks. Your report is ready. Do you have any questions for me?'),
  ];
}

/** Scenario A: the candidate goes straight to the optimal approach. */
export const LINES_A: TranscriptLine[] = scenarioA();
/** Scenario B: brute force first, one hint, the "abba" bug. */
export const LINES_B: TranscriptLine[] = scenarioB();
