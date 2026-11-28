// howToSay (cloud Gemini): the Chinese help. The candidate held the Chinese button and said in
// Chinese what they mean; the chosen speech engine wrote it down. The model says it the way a fluent
// engineer would say it out loud in English. The heard Chinese may hold sound-alike errors, which
// the model repairs from the sound, the problem and its vocabulary; it returns its reading as `meant`.

import type { TaskIO } from '@/contracts';
import { extractObject, looseText, text, textList } from '../json';
import { clipEnd, packTurns, sections } from '../packer';
import { arr, obj, str } from '../schema';
import { squash } from '../text';
import type { TaskSpec } from './types';

type In = TaskIO['howToSay']['in'];

const MAX_ALTS = 2;
const MAX_ZH_CHARS = 300;
const MAX_VOCABULARY = 30;
const HAN = /[㐀-鿿]/;

const SYSTEM = `A candidate in a coding interview said something in Chinese because they did not know how to put it in English. You get the Chinese as speech recognition wrote it. Say what they mean the way a fluent software engineer would say it out loud in an interview.

The Chinese may hold sound-alike errors: characters that sound like the intended words but mean something else (地归 for 递归 "recursion", 之真 for 指针 "pointer"). It may also mix in English terms. Guess the intended words from the sound, the problem and its vocabulary. "meant": the Chinese as you understand it; "say" follows that meaning.

Rules:
- "say": natural spoken English, first person, plain words, one or two short sentences. Same meaning, nothing added.
- When they ask how to say something in English ("……用英语怎么说", "……英文叫什么"), "say" is that thing itself in English, ready to use in the interview: the term or the phrase, not a translation of their question.
- "alts": one or two shorter or more casual ways to say the same thing.
- Use the usual technical terms (for example "brute force", "out of bounds", "edge case", "binary search").
- Do not explain, do not give advice, do not answer the interview problem.

Reply with JSON only: {"meant": "...", "say": "...", "alts": ["..."]}

Examples:
"因为数组已经排好序了，可以用二分查找" -> {"meant":"因为数组已经排好序了，可以用二分查找","say":"Since the array is already sorted, I can use binary search.","alts":["The array's sorted, so binary search works."]}
"我想先写一个暴力解，然后再优化" -> {"meant":"我想先写一个暴力解，然后再优化","say":"I'll start with a brute-force solution and then optimize it.","alts":["Let me do the brute force first, then improve it."]}
"这里要判断下标有没有越界" -> {"meant":"这里要判断下标有没有越界","say":"I need to check that the index doesn't go out of bounds here.","alts":["I should guard against going out of bounds."]}
"我想用两个之真从两头往中间走" -> {"meant":"我想用两个指针从两头往中间走","say":"I'd use two pointers that move in from both ends.","alts":["Two pointers, one at each end, moving inward."]}
"递归的出口英文叫什么" -> {"meant":"递归的出口英文叫什么","say":"the base case of the recursion","alts":["the base case"]}`;

function zhOf(input: In): string {
  return input.zh.replace(/\s+/g, ' ').trim();
}

export const howToSay: TaskSpec<'howToSay'> = {
  name: 'howToSay',
  system: SYSTEM,
  schema: obj({ meant: str(), say: str(), alts: arr(str()) }),

  buildPrompt(input) {
    const recent = packTurns(input.recent, { maxTurns: 2, maxTokens: 120 });
    const vocabulary = input.vocabulary.map((v) => clipEnd(v.trim(), 40)).filter(Boolean).slice(0, MAX_VOCABULARY);
    return sections(
      input.problemTitle.trim() && `Problem: ${clipEnd(input.problemTitle.trim(), 120)}`,
      vocabulary.length > 0 && `Vocabulary: ${vocabulary.join(', ')}`,
      recent && `Recent conversation (context only):\n${recent}`,
      `"${clipEnd(zhOf(input), MAX_ZH_CHARS)}" ->`,
    );
  },

  parse(raw) {
    const out = extractObject(raw);
    const say = text(out.say, 'say');
    const seen = new Set([squash(say)]);
    const alts: string[] = [];
    for (const alt of textList(out.alts)) {
      const cleaned = alt.replace(/^or:\s*/i, '');
      const key = squash(cleaned);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      alts.push(cleaned);
      if (alts.length === MAX_ALTS) break;
    }
    const meant = looseText(out.meant).replace(/\s+/g, ' ');
    // `meant` is Chinese text or nothing (the session then shows the heard text).
    return meant && HAN.test(meant) ? { meant: clipEnd(meant, MAX_ZH_CHARS), say, alts } : { say, alts };
  },
};
