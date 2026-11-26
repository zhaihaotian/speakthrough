// howToSay: the candidate asked (in Chinese, already machine-translated on this device) how to
// say something. Turn the literal translation into what a fluent engineer would say out loud.
// Wave 12: a SPOKEN_TEXT_TASKS task (the cloud first on any machine, Gemini Nano when it does not
// answer). With `zh` (the recogniser's Chinese) the model also repairs sound-alike errors from the
// sound, the problem and its vocabulary, and returns `meant`. Without `zh` the prompt is the old one.

import type { TaskIO } from '@/contracts';
import { extractObject, text, textList } from '../json';
import { clipEnd, packTurns, sections } from '../packer';
import { arr, obj, str } from '../schema';
import { asSentence, squash } from '../text';
import { looseText } from '../json';
import type { TaskSpec } from './types';

type Out = TaskIO['howToSay']['out'];

const MAX_ALTS = 2;

const SYSTEM = `A candidate in a coding interview wanted to say something but did not know how to put it in English. You get a literal machine translation of what they meant. Rewrite it the way a fluent software engineer would say it out loud in an interview.

When "Chinese" is given too, it comes from speech recognition and may hold sound-alike errors: characters that sound like the intended words but mean something else (地归 for 递归 "recursion", 之真 for 指针 "pointer"); the translation then carries the same error. Guess the intended words from the sound, the problem and its vocabulary. "meant": the Chinese as you understand it; "say" follows that meaning.

Rules:
- "say": natural spoken English, first person, plain words, one or two short sentences. Same meaning, nothing added.
- "alts": one or two shorter or more casual ways to say the same thing.
- Use the usual technical terms (for example "brute force", "out of bounds", "edge case", "binary search").
- Do not explain, do not give advice, do not answer the interview problem.

Reply with JSON only: {"say": "...", "alts": ["..."]}, with "meant" first when Chinese is given.

Examples:
"Because the array is already ordered, we can use dichotomy to look up" -> {"say":"Since the array is already sorted, I can use binary search.","alts":["The array's sorted, so binary search works."]}
"I want to first write a violent solution, then optimize it" -> {"say":"I'll start with a brute-force solution and then optimize it.","alts":["Let me do the brute force first, then improve it."]}
"Here it is necessary to judge whether the subscript crosses the boundary" -> {"say":"I need to check that the index doesn't go out of bounds here.","alts":["I should guard against going out of bounds."]}
"This place I am not too sure, let me think again" -> {"say":"I'm not completely sure about this part. Let me think it over.","alts":["Let me think about this part a bit more."]}
Chinese "我想用两个之真从两头往中间走" / "I want to use two Zhizhen to walk from both ends to the middle" -> {"meant":"我想用两个指针从两头往中间走","say":"I'd use two pointers that move in from both ends.","alts":["Two pointers, one at each end, moving inward."]}`;

/** Bounds of the Chinese path's extra context (the prompt also runs on Gemini Nano). */
const MAX_ZH_CHARS = 300;
const MAX_VOCABULARY = 30;
const HAN = /[\u3400-\u9fff]/;

function zhOf(input: TaskIO['howToSay']['in']): string {
  return (input.zh ?? '').replace(/\s+/g, ' ').trim();
}

function rule(input: TaskIO['howToSay']['in']): Out {
  // Without a model the translation itself is the best we have; tidy it and offer no alternatives.
  return { say: asSentence(input.english), alts: [] };
}

export const howToSay: TaskSpec<'howToSay'> = {
  name: 'howToSay',
  system: SYSTEM,
  schema: obj({ meant: str(), say: str(), alts: arr(str()) }, ['meant']),

  buildPrompt(input) {
    const recent = packTurns(input.recent, { maxTurns: 2, maxTokens: 120 });
    const english = `"${clipEnd(input.english.trim().replace(/\s+/g, ' '), 800)}"`;
    const zh = zhOf(input);
    if (!zh) return sections(recent && `Recent conversation (context only):\n${recent}`, `${english} ->`);
    const vocabulary = (input.vocabulary ?? []).map((v) => clipEnd(v.trim(), 40)).filter(Boolean).slice(0, MAX_VOCABULARY);
    return sections(
      input.problemTitle?.trim() && `Problem: ${clipEnd(input.problemTitle.trim(), 120)}`,
      vocabulary.length > 0 && `Vocabulary: ${vocabulary.join(', ')}`,
      recent && `Recent conversation (context only):\n${recent}`,
      `Chinese "${clipEnd(zh, MAX_ZH_CHARS)}" / ${input.english.trim() ? english : '(no translation)'} ->`,
    );
  },

  parse(raw, input) {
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
    const meant = zhOf(input) ? looseText(out.meant).replace(/\s+/g, ' ') : '';
    // `meant` is Chinese text or nothing (the session then shows the recogniser's text).
    return meant && HAN.test(meant) ? { meant: clipEnd(meant, MAX_ZH_CHARS), say, alts } : { say, alts };
  },

  rule,

  prefilter: (input) => (input.english.trim() || zhOf(input) ? null : { say: '', alts: [] }),
};
