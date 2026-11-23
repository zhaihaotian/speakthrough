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
/** A tip quotes a phrase, not a paragraph: the longest `said` (and `better`) worth showing. */
export const MAX_SAID_WORDS = 12;
const MAX_BETTER_WORDS = 18;

const SYSTEM = `You coach the English of a non-native speaker who is practising a coding interview. You get one thing they said, as text from speech recognition.

Decide whether there is ONE clear, small improvement worth learning: a more natural phrase, a grammar fix, or a more precise technical word. Most utterances are fine. When it is fine, set "improve" to false and leave the other fields empty. No tip is better than a weak tip.

Rules:
- "said": the 2 to 8 words to change, copied exactly from the utterance. Never the whole utterance, never words from two sentences, never half of a phrase.
- "better": how a fluent software engineer would say those words. Keep the meaning. It must really differ from "said".
- "why": two to four words, such as "more natural", "verb tense", "word choice".
- Speech recognition drops punctuation, capital letters and small words like "a" and "the": never correct those.
- Never comment on accent or pronunciation. Never change the technical idea. Do not correct style that is already fine.

Reply with JSON only: {"improve": true, "said": "...", "better": "...", "why": "..."}

Examples:
"I will make a loop for go through all the numbers" -> {"improve":true,"said":"make a loop for go through","better":"loop over","why":"more natural"}
"if the number is more bigger than the max I update it" -> {"improve":true,"said":"more bigger than","better":"bigger than","why":"double comparative"}
"yesterday I already solve a similar problem" -> {"improve":true,"said":"I already solve","better":"I already solved","why":"verb tense"}
"it cost a lot of memories" -> {"improve":true,"said":"a lot of memories","better":"a lot of memory","why":"word choice"}
"First I sort the list. Then I look at each pair of neighbours, and if two of them is equal I return true. That takes n log n." -> {"improve":true,"said":"two of them is equal","better":"two of them are equal","why":"verb agreement"}
"I think a binary search works here because the array is sorted" -> {"improve":false,"said":"","better":"","why":""}
"okay so the left pointer starts at zero" -> {"improve":false,"said":"","better":"","why":""}
"Is the list sorted? And can it have negative numbers?" -> {"improve":false,"said":"","better":"","why":""}`;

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
  // Not before a comparative or "the/as" ("two times faster" is right; "twice faster" is not),
  // and not in fixed phrases ("at one time", "one time password").
  [/(?<!\b(?:at|for|the|a) )\bone time\b(?! (?:faster|slower|bigger|smaller|more|less|the|as|password|pad|code|fee|cost|setup|use)\b)/i, () => 'once', 'more natural'],
  [/\btwo times\b(?! (?:faster|slower|bigger|smaller|larger|longer|shorter|more|less|the|as|that|this|[a-z]+er)\b)/i, () => 'twice', 'more natural'],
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
  // The one tip whose "said" is everything they said: the hesitation is the thing to replace.
  const said = silent ? u : (u.match(/\S+/g) ?? []).slice(0, MAX_SAID_WORDS).join(' ');
  return { said, better, why: 'buys thinking time' };
}

/**
 * Hand-checked learner patterns. Each is a real mistake with one right answer, so these tips are
 * kept even where the fix is a single small word ("depends of" → "depends on").
 */
function curated(input: In): Out {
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

function rule(input: In): Out {
  return hesitation(input) ?? curated(input);
}

/**
 * The exact slice of the utterance that the model quoted, on word boundaries, or null when those
 * words are not in there in that order. Matching ignores case and punctuation, which the model
 * often tidies.
 */
function locate(utterance: string, said: string): string | null {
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

// Words a phrase cannot end on without cutting its clause: "Can the string be empty? And is".
const DANGLING_END = new Set((
  'and or but so because the a an is are was were am if when while that which who i we you he she they my your our their '
  + 'will would can could should do does did has have had not very also then'
).split(' '));
// Small words that speech recognition drops or swaps; a tip that only changes one of them is noise.
const FUNCTION_WORDS = new Set((
  'a an the to of in on at for with by from as is are was were be been am do does did has have had it its this that these those '
  + 'and or but so if then than i we you he she they me my your our their will would can could should'
).split(' '));

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/**
 * Words as a tip is judged: quotes around a word dropped ('b' is b) and number words as digits
 * ("two" is 2), so a tip that only adds quotes or writes a number in digits changes nothing.
 */
function tipWords(text: string): string[] {
  return words(text)
    .map((word) => word.replace(/^'+|'+$/g, ''))
    .filter(Boolean)
    .map((word) => {
      const n = NUMBER_WORDS.indexOf(word);
      return n >= 0 ? String(n) : word;
    });
}

function difference(from: readonly string[], minus: readonly string[]): string[] {
  const left = [...minus];
  return from.filter((word) => {
    const at = left.indexOf(word);
    if (at < 0) return true;
    left.splice(at, 1);
    return false;
  });
}

/** Why a model's tip is not worth showing, or null when it is. */
export function tipProblem(utterance: string, said: string, better: string): string | null {
  const saidWords = words(said);
  const betterWords = words(better);
  if (saidWords.length === 0 || betterWords.length === 0) return 'empty';
  if (saidWords.length > MAX_SAID_WORDS) return 'said is too long';
  if (betterWords.length > MAX_BETTER_WORDS || better.length > said.length * 3 + 40) return 'better is too long';
  if (squash(said) === squash(utterance)) return 'said is the whole utterance';
  // Sentence punctuation inside the quote: it runs from one sentence into the next.
  if (/[.!?]["'”)]?\s+\S/.test(said)) return 'said crosses a sentence';
  if (DANGLING_END.has(saidWords[saidWords.length - 1] ?? '')) return 'said cuts a clause';
  const removed = difference(tipWords(said), tipWords(better));
  const added = difference(tipWords(better), tipWords(said));
  if (removed.length === 0 && added.length === 0) return 'better only changes punctuation or word order';
  if (removed.length <= 1 && added.length <= 1 && [...removed, ...added].every((word) => FUNCTION_WORDS.has(word))) return 'better changes one small word';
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
    // Each "no usable tip" below is a normal answer, not a failure; the hand-checked patterns
    // still get their say, so a known mistake is not lost because the model looked elsewhere.
    if (out.improve === false) return curated(input);
    const said = locate(input.utterance, looseText(out.said));
    const better = looseText(out.better);
    if (!said || !better || tipProblem(input.utterance, said, better) !== null) return curated(input);
    if (mentionsAccent(better)) return curated(input);
    const why = looseText(out.why);
    return { said, better, why: why && !mentionsAccent(why) && words(why).length <= 6 ? why : null };
  },

  rule,

  prefilter(input) {
    const pause = hesitation(input);
    if (pause) return pause;
    return words(input.utterance).length < MIN_WORDS ? NOTHING : null;
  },
};
