// refineTurn (lead mode, Gemini Nano on the device): the turn as recognised, with obvious
// recognition errors fixed from the problem's and the code's vocabulary, nothing else changed.
// It runs beside the cloud interviewer call and never delays a reply; its text replaces the
// transcript line, so the report and the English coaching read the cleaner words.

import { extractObject, text } from '../json';
import { clipEnd, sections } from '../packer';
import { obj, str } from '../schema';
import type { TaskSpec } from './types';

const SYSTEM = `You fix speech recognition errors in what a candidate said in a coding interview in Python.
Fix only obvious mishearings: words that sound like a term from the vocabulary or like what the sentence clearly means ("hash mat" -> "hash map", "the coins lists" stays).
Keep every other word, the word order and the candidate's own English mistakes exactly as they are. Do not answer, explain, shorten or add anything.
Reply with JSON only: {"text": "..."}`;

export const refineTurn: TaskSpec<'refineTurn'> = {
  name: 'refineTurn',
  system: SYSTEM,
  schema: obj({ text: str() }),

  buildPrompt(input) {
    const vocabulary = input.vocabulary.map((v) => clipEnd(v.trim(), 40)).filter(Boolean).slice(0, 40);
    return sections(
      vocabulary.length > 0 && `Vocabulary: ${vocabulary.join(', ')}`,
      `Heard: "${clipEnd(input.text.trim().replace(/\s+/g, ' '), 1200)}"`,
    );
  },

  parse(raw) {
    return { text: text(extractObject(raw).text, 'text') };
  },

  // No model: the heard text stands (the session then changes nothing).
  rule: (input) => ({ text: input.text }),
};
