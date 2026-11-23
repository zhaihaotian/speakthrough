// classifyApproach: which of the problem's known approaches is the candidate describing? The
// model only matches; the quality label follows from the matched approach's tier, so the model
// cannot call a brute force "optimal".

import type { ApproachMatch, TaskIO } from '@/contracts';
import { BadOutputError, extractObject, looseText } from '../json';
import { clipEnd, clipMiddle, packTurns, sections } from '../packer';
import { obj, oneOf, str } from '../schema';
import { flat, stems } from '../text';
import type { TaskSpec } from './types';

type In = TaskIO['classifyApproach']['in'];

const NONE = 'none';
/** How many more keyword words another approach of the same tier needs to overrule the model. */
const CLEAR_MARGIN = 3;
const VERDICTS = ['match', 'wrong', 'unclear'] as const;

const SYSTEM = `You match what a candidate said in a coding interview to a list of known approaches for the problem. The text comes from speech recognition.

Reply with JSON only: {"id": "...", "verdict": "..."}
- "id": the id of the approach the candidate is describing, or "none".
- "verdict": "match" when an approach fits; "wrong" only when the idea clearly cannot solve the problem; "unclear" when it is too vague or matches nothing on the list.
Match the idea, not the exact words. If two approaches fit, choose the one whose details the candidate actually mentioned. Do not guess from a single word.

Examples (problem: find two numbers in an array that add up to a target)
Approaches:
pairs | check every pair | brute | Compare each number with every later number.
sort-pointers | sort and two pointers | better | Sort, then move one pointer from each end toward the middle.
complement-map | hash map of complements | optimal | For each number, look up target minus the number in a hash map of what was seen.
Candidate: "for every number I just look at all the other numbers and see if they sum to the target" -> {"id":"pairs","verdict":"match"}
Candidate: "I remember each value I have seen in a dictionary and for the current one I check if target minus it is there" -> {"id":"complement-map","verdict":"match"}
Candidate: "first I sort it then I use left and right and move them depending on the sum" -> {"id":"sort-pointers","verdict":"match"}
Candidate: "I just return the two biggest numbers" -> {"id":"none","verdict":"wrong"}
Candidate: "I think I will do some kind of loop and keep some information" -> {"id":"none","verdict":"unclear"}`;

// "instead of the brute force", "I don't want to do two loops": the phrase right after is rejected, not proposed.
const NEGATION = /\b(?:not|don't|do not|won't|instead of|rather than|without|avoid|avoiding|better than|other than|unlike)(?: [\w']+){0,4} ?$/;

/** Keyword score for one approach: longer phrases count more; a phrase the candidate rejects counts nothing. */
function score(utteranceFlat: string, keywords: readonly string[]): number {
  let total = 0;
  for (const keyword of keywords) {
    const phrase = flat(keyword);
    if (!phrase) continue;
    const at = ` ${utteranceFlat} `.indexOf(` ${phrase} `);
    if (at < 0) {
      // Fall back to stems so "nested loops" matches the keyword "nested loop".
      const said = stems(utteranceFlat).join(' ');
      const want = stems(phrase).join(' ');
      if (!want || !` ${said} `.includes(` ${want} `)) continue;
    } else if (NEGATION.test(utteranceFlat.slice(Math.max(0, at - 40), at))) {
      continue;
    }
    total += phrase.split(' ').length;
  }
  return total;
}

function rule(input: In): ApproachMatch {
  const said = flat(input.utterance);
  let best: { id: string; tier: ApproachMatch['quality']; points: number } | null = null;
  for (const approach of input.approaches) {
    const points = score(said, approach.keywords);
    // On a tie the earlier approach wins. The list runs from brute force to optimal, so a tie
    // never credits the candidate with more than they clearly said.
    if (points > 0 && (best === null || points > best.points)) best = { id: approach.id, tier: approach.tier, points };
  }
  return best ? { id: best.id, quality: best.tier } : { id: null, quality: 'unclear' };
}

export const classifyApproach: TaskSpec<'classifyApproach'> = {
  name: 'classifyApproach',
  system: SYSTEM,
  schema: obj({ id: str(), verdict: oneOf(VERDICTS) }),

  buildPrompt(input) {
    // Keywords stay out of the prompt: they are for the rule, and they would tempt the model to
    // match on single words.
    const approaches = input.approaches
      .slice(0, 8)
      .map((a) => `${a.id} | ${a.name} | ${a.tier} | ${clipEnd(a.summary, 240)}`)
      .join('\n');
    const recent = packTurns(input.recent, { maxTurns: 3, maxTokens: 180 });
    return sections(
      `Approaches:\n${approaches || '(none)'}`,
      recent && `Recent conversation:\n${recent}`,
      `Candidate: "${clipMiddle(input.utterance.trim().replace(/\s+/g, ' '), 2000)}" ->`,
    );
  },

  parse(raw, input) {
    const out = extractObject(raw);
    const id = looseText(out.id);
    const verdict = looseText(out.verdict).toLowerCase();
    const matched = input.approaches.find((a) => a.id.toLowerCase() === id.toLowerCase());
    if (matched) {
      // Two approaches of the same tier are easy for a small model to swap ("a hash set and two
      // pointers" read as the last-seen map). When the candidate's own words clearly name the
      // other one, those words win; the quality is the same either way.
      const said = flat(input.utterance);
      const own = score(said, matched.keywords);
      const named = input.approaches.find((a) => a.id !== matched.id && a.tier === matched.tier && score(said, a.keywords) >= own + CLEAR_MARGIN);
      return named ? { id: named.id, quality: named.tier } : { id: matched.id, quality: matched.tier };
    }
    if (id && id.toLowerCase() !== NONE && id.toLowerCase() !== 'null') throw new BadOutputError(`unknown approach id "${id}"`);
    return { id: null, quality: verdict === 'wrong' ? 'wrong' : 'unclear' };
  },

  rule,
};
