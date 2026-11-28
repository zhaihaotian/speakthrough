// refineTurn (Gemini Nano, background): the turn as heard, with obvious recognition errors fixed
// from the problem's and the code's vocabulary, nothing else changed. It runs beside the cloud
// interviewer call and never delays a reply; its text replaces the transcript line, so the report
// and the English coaching read the cleaner words.
//
// Measured 2026-11-28 in Chrome (Container With Most Water, 20 right sentences and 8 misheard ones,
// each twice): the old prompt with its examples ("the coins lists" stays) turned "two lines" into
// "two coins" or "two container" (19 of 20 right sentences kept, 4 of 8 fixed). This prompt with
// the problem's opening sentences kept 20 of 20 and fixed 4 of 8; without the problem it kept 16.

import { extractObject, text } from '../json';
import { clipEnd, sections } from '../packer';
import { obj, str } from '../schema';
import type { TaskSpec } from './types';

const SYSTEM = `You fix speech recognition errors in what a candidate said in a coding interview in Python.
Most sentences are already right: return them unchanged.
Change a word only when the sentence makes no sense with it and a vocabulary word that sounds almost the same makes it make sense.
Keep everything else exactly as heard, including the candidate's own grammar mistakes. Do not answer, explain, shorten or add anything.
Reply with JSON only: {"text": "..."}`;

/** "Container With Most Water. You are given … Vertical line i stands …": the title and the statement's first two sentences. */
export function problemContext(title: string, statement: string): string {
  const sentences = statement.replace(/`/g, '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/).slice(0, 2).join(' ');
  return `Problem: ${clipEnd(title.trim(), 80)}. ${clipEnd(sentences, 300)}`.trim();
}

export const refineTurn: TaskSpec<'refineTurn'> = {
  name: 'refineTurn',
  system: SYSTEM,
  schema: obj({ text: str() }),

  buildPrompt(input) {
    const vocabulary = input.vocabulary.map((v) => clipEnd(v.trim(), 40)).filter(Boolean).slice(0, 40);
    return sections(
      problemContext(input.problemTitle, input.statement),
      vocabulary.length > 0 && `Vocabulary: ${vocabulary.join(', ')}`,
      `Heard: "${clipEnd(input.text.trim().replace(/\s+/g, ' '), 1200)}"`,
    );
  },

  parse(raw) {
    return { text: text(extractObject(raw).text, 'text') };
  },
};
