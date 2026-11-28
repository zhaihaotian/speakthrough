// polishEnglish (Gemini Nano, background): one small, reusable improvement to what the candidate
// just said, or nothing. Most utterances are fine and get nothing. Never about accent or
// pronunciation. The model decides; code only checks that its tip quotes the utterance and changes
// something worth showing, and shows nothing otherwise.

import type { TaskIO } from '@/contracts';
import { BadOutputError, extractObject, looseText } from '../json';
import { clipMiddle } from '../packer';
import { bool, obj, str } from '../schema';
import { mentionsAccent, squash, words } from '../text';
import type { TaskSpec } from './types';

type Out = TaskIO['polishEnglish']['out'];

const NOTHING: Out = { said: null, better: null, why: null };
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
- When the candidate sounds frustrated or swears, set "improve" to false: that is not the moment for a tip.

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

function forms(starts: readonly string[], ending: string, ...fulls: readonly string[]): [string, string[]][] {
  return starts.map((start) => [start + ending, fulls.map((full) => `${start} ${full}`)]);
}

// Contractions and their full forms. Words reach here lowercased with straight apostrophes.
const CONTRACTIONS = new Map<string, string[]>([
  ["i'm", ['i am']], ["let's", ['let us']], ['cannot', ['can not']], ["can't", ['can not']], ["won't", ['will not']],
  ...forms(['do', 'does', 'did', 'is', 'are', 'was', 'were', 'have', 'has', 'had', 'would', 'could', 'should', 'must', 'need'], "n't", 'not'),
  ...forms(['we', 'you', 'they'], "'re", 'are'),
  ...forms(['i', 'we', 'you', 'they', 'could', 'would', 'should', 'might', 'must'], "'ve", 'have'),
  ...forms(['i', 'we', 'you', 'they', 'he', 'she', 'it', 'that', 'there'], "'ll", 'will'),
  // "'s" and "'d" read two ways (see PERFECT_ONLY), and only after these words is "'s" never a
  // possessive ("John's" stays).
  ...forms(['it', 'that', 'there', 'what', 'he', 'she', 'here', 'where', 'who', 'how'], "'s", 'is', 'has'),
  ...forms(['i', 'we', 'you', 'they', 'he', 'she', 'it', 'that', 'who'], "'d", 'would', 'had'),
]);

// After "'s" and "'d" these words read only as "has" and "had": "is been", "would been" and "is
// happened" are not English, so "it is been" → "it's been" fixes the auxiliary and is a real tip.
const PERFECT_ONLY = new Set(['been', 'happened', 'occurred', 'existed']);
// The auxiliaries an "n't" can hang on. "Isn't it" expands to "is not it", but English says "is it
// not": a "not" right after one of these is read one word later, on both sides, so the expansion
// that moves the subject matches ("why don't we" = "why do we not") while "I not have" stays wrong.
const NOT_AUX = new Set(['do', 'does', 'did', 'is', 'are', 'was', 'were', 'have', 'has', 'had', 'would', 'could', 'should', 'must', 'need', 'can', 'will']);

function notAfterSubject(reading: string): string {
  const w = reading.split(' ');
  for (let i = 1; i < w.length - 1; i += 1) {
    if (w[i] === 'not' && NOT_AUX.has(w[i - 1] ?? '')) {
      [w[i], w[i + 1]] = [w[i + 1] ?? '', 'not'];
      i += 1;
    }
  }
  return w.join(' ');
}

// Two-way contractions double the readings each time; past this many the rest are not tried, so a
// long phrase stays cheap (a pure contraction then may show, which costs one weak tip, not a hang).
const MAX_READINGS = 64;

/**
 * Every full-word sequence the phrase can stand for, in its own word order: a two-way contraction
 * gives both readings, so "it's" matches "it is" and "it has" but never "is it".
 */
function fullReadings(text: string): Set<string> {
  const tokens = tipWords(text);
  let readings = [''];
  tokens.forEach((word, i) => {
    let fulls = CONTRACTIONS.get(word) ?? [word];
    if (fulls.length > 1 && PERFECT_ONLY.has(tokens[i + 1] ?? '')) fulls = fulls.filter((full) => /\bha[sd]$/.test(full));
    const next = new Set<string>();
    for (const reading of readings) for (const full of fulls) next.add(`${reading} ${full}`);
    readings = [...next].slice(0, MAX_READINGS);
  });
  return new Set(readings.map((reading) => notAfterSubject(reading.trim())));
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
  // Seen with real Gemini Nano: "I am done" → "I'm done" on a sentence that was fine.
  // In order: "where is it" → "where it is" moves words, which is a real fix for an embedded question.
  const saidReadings = fullReadings(said);
  if ([...fullReadings(better)].some((reading) => saidReadings.has(reading))) return 'better only changes punctuation or contractions';
  // On the words as written: "I am not understand" → "I don't understand" fixes "am", not one small word.
  // No word added or removed here means the order changed, which the check above found real.
  const removed = difference(tipWords(said), tipWords(better));
  const added = difference(tipWords(better), tipWords(said));
  const changed = [...removed, ...added];
  if (changed.length > 0 && removed.length <= 1 && added.length <= 1 && changed.every((word) => FUNCTION_WORDS.has(word))) return 'better changes one small word';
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
    // Each "no usable tip" below is a normal answer, not a failure: nothing is shown.
    if (out.improve === false) return NOTHING;
    const said = locate(input.utterance, looseText(out.said));
    const better = looseText(out.better);
    if (!said || !better || tipProblem(input.utterance, said, better) !== null) return NOTHING;
    if (mentionsAccent(better)) return NOTHING;
    const why = looseText(out.why);
    return { said, better, why: why && !mentionsAccent(why) && words(why).length <= 6 ? why : null };
  },
};
