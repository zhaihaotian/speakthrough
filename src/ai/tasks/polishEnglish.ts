// polishEnglish: one small, reusable improvement to what the candidate just said, or nothing.
// Most utterances are fine and get nothing. Never about accent or pronunciation.

import type { TaskIO } from '@/contracts';
import { BadOutputError, extractObject, looseText } from '../json';
import { clipMiddle } from '../packer';
import { bool, obj, str } from '../schema';
import { mentionsAccent, squash, words } from '../text';
import { fillerShare } from './cues';
import type { TaskSpec } from './types';

type In = TaskIO['polishEnglish']['in'];
type Out = TaskIO['polishEnglish']['out'];

const NOTHING: Out = { said: null, better: null, why: null };
/** Shorter than this and there is not enough to improve. */
const MIN_WORDS = 5;

const SYSTEM = `You coach the English of a non-native speaker who is practising a coding interview. You get one thing they said, as text from speech recognition: ignore missing punctuation, capital letters and words that were probably misheard.

Decide whether there is ONE clear, small improvement worth learning: a more natural phrase, a grammar fix, or a more precise technical word. Most utterances are fine. When it is fine, set "improve" to false and leave the other fields empty.

Rules:
- "said": the phrase to change, copied exactly from the utterance. A few words, not the whole sentence.
- "better": how a fluent software engineer would say that phrase. Keep the meaning.
- "why": two to four words, such as "more natural", "verb tense", "word choice", "missing article".
- Never comment on accent or pronunciation. Never change the technical idea. Do not correct style that is already fine.

Reply with JSON only: {"improve": true, "said": "...", "better": "...", "why": "..."}

Examples:
"I will make a loop for go through all the numbers" -> {"improve":true,"said":"make a loop for go through all the numbers","better":"loop over all the numbers","why":"more natural"}
"if the number is more bigger than the max I update it" -> {"improve":true,"said":"more bigger than","better":"bigger than","why":"double comparative"}
"yesterday I already solve a similar problem" -> {"improve":true,"said":"I already solve","better":"I already solved","why":"verb tense"}
"it cost a lot of memories" -> {"improve":true,"said":"a lot of memories","better":"a lot of memory","why":"word choice"}
"I think a binary search works here because the array is sorted" -> {"improve":false,"said":"","better":"","why":""}
"okay so the left pointer starts at zero" -> {"improve":false,"said":"","better":"","why":""}`;

// What to say instead of going silent. Shown when the "utterance" is a long hesitation.
const THINKING_PHRASES = [
  'Let me think about this for a moment.',
  'Give me a second to think this through.',
  'Let me take a moment to check my idea.',
  "That's a good question. Let me think.",
];
const SILENCE = /^\(?\s*\d+\s*(?:seconds?|secs?|s)\s+of\s+silence\s*\)?$/i;

const BASE_FORM: Record<string, string> = { saw: 'see', went: 'go', found: 'find', wrote: 'write', knew: 'know', thought: 'think', got: 'get' };
const PARTICIPLE: Record<string, string> = { see: 'seen', write: 'written', solve: 'solved', use: 'used', store: 'stored', handle: 'handled' };
const group = (m: RegExpExecArray): string => (m[1] ?? '').toLowerCase();

/** Common learner patterns, for when no model is available: [pattern, fix, reason]. */
const PATTERNS: [RegExp, (m: RegExpExecArray) => string, string][] = [
  [/\bmore (better|faster|bigger|smaller|easier|slower|simpler|cheaper|quicker)\b/i, (m) => group(m), 'double comparative'],
  [/\bone time\b/i, () => 'once', 'more natural'],
  [/\btwo times\b/i, () => 'twice', 'more natural'],
  [/\bI already (see|check|visit|use|add|store|count|solve|write|handle|sort)\b/i, (m) => `I've already ${PARTICIPLE[group(m)] ?? `${group(m)}ed`}`, 'verb tense'],
  [/\bI didn't (saw|went|found|wrote|knew|thought|got)\b/i, (m) => `I didn't ${BASE_FORM[group(m)] ?? group(m)}`, 'verb form'],
  [/\bdiscuss about\b/i, () => 'discuss', 'no preposition'],
  [/\bexplain you\b/i, () => 'explain to you', 'missing preposition'],
  [/\b(?:I am|I'm) agree\b/i, () => 'I agree', 'grammar'],
  [/\bdepends? of\b/i, () => 'depends on', 'preposition'],
  [/\bis depends? on\b/i, () => 'depends on', 'grammar'],
  [/\blet me to\b/i, () => 'let me', 'grammar'],
  [/\bcan able to\b/i, () => 'can', 'grammar'],
  [/\breturn back\b/i, () => 'return', 'redundant word'],
  [/\brepeat again\b/i, () => 'repeat', 'redundant word'],
  [/\ba lot of memories\b/i, () => 'a lot of memory', 'word choice'],
  [/\bin the another\b/i, () => 'in the other', 'grammar'],
  [/\bvery much (faster|slower|bigger|smaller|better)\b/i, (m) => `much ${group(m)}`, 'more natural'],
  [/\b(?:the|a|this) same with\b/i, () => 'the same as', 'preposition'],
];

function hesitation(input: In): Out | null {
  const u = input.utterance.trim();
  const silent = SILENCE.test(u);
  const tokens = words(u);
  if (!silent && !(tokens.length >= 4 && fillerShare(u) >= 0.6)) return null;
  // Rotate by length so the same card does not show every time; no randomness, so tests are stable.
  const better = THINKING_PHRASES[u.length % THINKING_PHRASES.length] ?? THINKING_PHRASES[0] ?? '';
  return { said: u, better, why: 'buys thinking time' };
}

function rule(input: In): Out {
  const pause = hesitation(input);
  if (pause) return pause;
  const u = input.utterance;
  if (words(u).length < MIN_WORDS) return NOTHING;
  for (const [pattern, fix, why] of PATTERNS) {
    const m = pattern.exec(u);
    if (!m) continue;
    const better = fix(m);
    if (squash(better) === squash(m[0])) continue;
    return { said: m[0], better, why };
  }
  return NOTHING;
}

/** The exact slice of the utterance that the model quoted, or null when it is not in there. */
function locate(utterance: string, said: string): string | null {
  const at = utterance.toLowerCase().indexOf(said.toLowerCase());
  if (at >= 0) return utterance.slice(at, at + said.length);
  // The model often tidies punctuation or spacing; match on letters and map back to a word span.
  const target = squash(said);
  if (!target) return null;
  const tokens = [...utterance.matchAll(/\S+/g)];
  for (let i = 0; i < tokens.length; i += 1) {
    let joined = '';
    for (let j = i; j < tokens.length; j += 1) {
      joined += squash(tokens[j]?.[0] ?? '');
      if (joined.length > target.length) break;
      if (joined === target) {
        const first = tokens[i];
        const last = tokens[j];
        if (!first || !last) return null;
        return utterance.slice(first.index, last.index + last[0].length).replace(/^[("'“]+|[.,;:!?)"'”]+$/g, '');
      }
    }
  }
  return null;
}

export const polishEnglish: TaskSpec<'polishEnglish'> = {
  name: 'polishEnglish',
  system: SYSTEM,
  schema: obj({ improve: bool(), said: str(), better: str(), why: str() }),

  buildPrompt: (input) => `"${clipMiddle(input.utterance.trim().replace(/\s+/g, ' '), 1200)}" ->`,

  parse(raw, input) {
    const out = extractObject(raw);
    if (typeof out.improve !== 'boolean' && typeof out.said !== 'string') throw new BadOutputError('neither "improve" nor "said" in the output');
    if (out.improve === false) return NOTHING;
    const said = locate(input.utterance, looseText(out.said));
    const better = looseText(out.better);
    // Each of these means "no usable tip", which is a normal answer, not a failure.
    if (!said || !better || squash(better) === squash(said)) return NOTHING;
    if (better.length > said.length * 3 + 40) return NOTHING;
    if (mentionsAccent(better)) return NOTHING;
    const why = looseText(out.why);
    return { said, better, why: why && !mentionsAccent(why) ? why : null };
  },

  rule,

  prefilter(input) {
    const pause = hesitation(input);
    if (pause) return pause;
    return words(input.utterance).length < MIN_WORDS ? NOTHING : null;
  },
};
