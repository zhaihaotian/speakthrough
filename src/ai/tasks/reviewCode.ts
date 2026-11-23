// reviewCode (cloud): complexity and quality of code that already passes every hidden test.
// Correctness is decided by the tests in the browser, never by a model. This is one of the two
// moments the candidate's code leaves the device; nothing they said is sent.

import type { TaskIO } from '@/contracts';
import { compareBigO, normalizeBigO, sameBigO } from '@/shared/bigO';
import { BadOutputError, extractObject, looseText, textList } from '../json';
import { clipEnd, packCode, sections } from '../packer';
import { arr, obj, str } from '../schema';
import { asSentence, firstSentences } from '../text';
import type { TaskSpec } from './types';

type In = TaskIO['reviewCode']['in'];

const MAX_QUALITY_NOTES = 3;
const DEFAULT_PRAISE = 'Okay, that works.';

const SYSTEM = `You review a Python solution a candidate wrote in a coding interview. It already passes every test, so do not look for bugs and do not judge correctness. Work out its time and space complexity from the code itself, then compare it with the known approaches.

Reply with JSON only:
{"time": "O(...)", "space": "O(...)", "approachId": "...", "quality": ["..."], "praise": "..."}

- "time", "space": worst-case big-O of this code. Use the same notation and variable names as the approach list: O(1), O(log n), O(n), O(n log n), O(n^2), O(n*m), O(k). Space means extra space, not counting the input. Judge the code as written: a slice, a sort or a membership test on a list inside a loop all cost time.
- "approachId": the id of the listed approach this code implements, or "none".
- "quality": up to 3 short notes (under 15 words each) about the code itself: naming, structure, leftovers, readability, handling of edge cases. Mention what is good as well as what to improve. [] when nothing is worth saying.
- "praise": one short, honest sentence an interviewer would say first, such as "Nice, that's clean." or "Okay, that works." No hint, no complexity, no question.`;

/** `a` grows no faster than `b`. Falls back to exact equality when either side is not a known class. */
function atMost(a: string, b: string): boolean {
  if (sameBigO(a, b)) return true;
  const order = compareBigO(a, b);
  return order !== null && order <= 0;
}

export const reviewCode: TaskSpec<'reviewCode'> = {
  name: 'reviewCode',
  system: SYSTEM,
  schema: obj({ time: str(), space: str(), approachId: str(), quality: arr(str()), praise: str() }),

  buildPrompt(input: In) {
    const approaches = input.approaches.map((a) => `${a.id} | ${a.name} | time ${a.time} | space ${a.space}`).join('\n');
    return sections(
      `Problem: ${clipEnd(input.statement, 4000)}`,
      `Signature: ${clipEnd(input.entry, 300)}`,
      `Known approaches:\n${approaches || '(none listed)'}`,
      `Candidate's code:\n\`\`\`python\n${packCode(input.code, 6000)}\n\`\`\``,
    );
  },

  parse(raw, input) {
    const out = extractObject(raw);
    const time = normalizeBigO(looseText(out.time));
    const space = normalizeBigO(looseText(out.space));
    // The policy compares these with the bank's complexities, so anything non-canonical is useless.
    if (!time || !space) throw new BadOutputError(`complexity is not big-O: "${String(out.time)}" / "${String(out.space)}"`);
    const id = looseText(out.approachId).toLowerCase();
    const matched = input.approaches.find((a) => a.id.toLowerCase() === id);
    const optimal = input.approaches.some((a) => a.tier === 'optimal' && atMost(time, a.time) && atMost(space, a.space));
    const quality = textList(out.quality).map((note) => clipEnd(note, 160)).slice(0, MAX_QUALITY_NOTES);
    const praise = firstSentences(looseText(out.praise), 1);
    return {
      time,
      space,
      optimal,
      approachId: matched ? matched.id : null,
      quality,
      praise: praise ? asSentence(praise) : DEFAULT_PRAISE,
    };
  },
};
