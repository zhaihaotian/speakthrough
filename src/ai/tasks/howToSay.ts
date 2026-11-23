// howToSay: the candidate asked (in Chinese, already machine-translated on this device) how to
// say something. Turn the literal translation into what a fluent engineer would say out loud.

import type { TaskIO } from '@/contracts';
import { extractObject, text, textList } from '../json';
import { clipEnd, packTurns, sections } from '../packer';
import { arr, obj, str } from '../schema';
import { asSentence, squash } from '../text';
import type { TaskSpec } from './types';

type Out = TaskIO['howToSay']['out'];

const MAX_ALTS = 2;

const SYSTEM = `A candidate in a coding interview wanted to say something but did not know how to put it in English. You get a literal machine translation of what they meant. Rewrite it the way a fluent software engineer would say it out loud in an interview.

Rules:
- "say": natural spoken English, first person, plain words, one or two short sentences. Same meaning, nothing added.
- "alts": one or two shorter or more casual ways to say the same thing.
- Use the usual technical terms (for example "brute force", "out of bounds", "edge case", "binary search").
- Do not explain, do not give advice, do not answer the interview problem.

Reply with JSON only: {"say": "...", "alts": ["..."]}

Examples:
"Because the array is already ordered, we can use dichotomy to look up" -> {"say":"Since the array is already sorted, I can use binary search.","alts":["The array's sorted, so binary search works."]}
"I want to first write a violent solution, then optimize it" -> {"say":"I'll start with a brute-force solution and then optimize it.","alts":["Let me do the brute force first, then improve it."]}
"Here it is necessary to judge whether the subscript crosses the boundary" -> {"say":"I need to check that the index doesn't go out of bounds here.","alts":["I should guard against going out of bounds."]}
"This place I am not too sure, let me think again" -> {"say":"I'm not completely sure about this part. Let me think it over.","alts":["Let me think about this part a bit more."]}`;

function rule(input: TaskIO['howToSay']['in']): Out {
  // Without a model the translation itself is the best we have; tidy it and offer no alternatives.
  return { say: asSentence(input.english), alts: [] };
}

export const howToSay: TaskSpec<'howToSay'> = {
  name: 'howToSay',
  system: SYSTEM,
  schema: obj({ say: str(), alts: arr(str()) }),

  buildPrompt(input) {
    const recent = packTurns(input.recent, { maxTurns: 2, maxTokens: 120 });
    return sections(
      recent && `Recent conversation (context only):\n${recent}`,
      `"${clipEnd(input.english.trim().replace(/\s+/g, ' '), 800)}" ->`,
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
    return { say, alts };
  },

  rule,

  prefilter: (input) => (input.english.trim() ? null : { say: '', alts: [] }),
};
