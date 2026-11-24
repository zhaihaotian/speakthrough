// Splits an interviewer line into sentences for speechSynthesis: one sentence per utterance,
// because Chrome cuts a network voice off after about 15 seconds of one utterance.

/** Words that end in a period without ending the sentence. */
const ABBREVIATIONS = new Set(['e.g', 'i.e', 'etc', 'vs', 'mr', 'mrs', 'ms', 'dr', 'prof', 'approx', 'no', 'fig', 'st']);

/** About 15 seconds of speech at a normal pace. */
export const MAX_SENTENCE_CHARS = 220;

const TERMINATOR = /[.!?…]+["'”’)\]]*(?=\s|$)/g;

function endsSentence(text: string, punctuationAt: number, end: number): boolean {
  if (end >= text.length) return true;
  // '?', '!' and '…' always end a sentence; only a lone run of periods needs a closer look.
  if (/[!?…]/.test(text.slice(punctuationAt, end))) return true;
  const before = text.slice(0, punctuationAt);
  const word = before.slice(before.lastIndexOf(' ') + 1).replace(/^[("'“‘[]+/, '').toLowerCase();
  if (ABBREVIATIONS.has(word)) return false;
  const next = text.slice(end).trimStart().charAt(0);
  // "about 3 sec. per item", "wait... what": the sentence goes on in lower case.
  return !/\p{Ll}/u.test(next);
}

/** Breaks a sentence that is too long for one utterance at a comma or, failing that, a space. */
function wrap(sentence: string, maxLen: number): string[] {
  const out: string[] = [];
  let rest = sentence;
  while (rest.length > maxLen) {
    const head = rest.slice(0, maxLen + 1);
    let cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '), head.lastIndexOf(' — '), head.lastIndexOf(' – '));
    // A clause break near the start would leave a tiny first piece; a plain space is better.
    if (cut < maxLen * 0.4) cut = head.lastIndexOf(' ');
    else cut += 1;
    if (cut <= 0) cut = maxLen;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * A line as it is spoken and cached: runs of spaces collapsed, blank lines dropped. Line breaks
 * are kept, because they are sentence ends for the browser voice.
 */
export function cleanLine(text: string): string {
  return text.split(/[\r\n]+/).map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

/**
 * How fast the cloud voice gets through text, in characters a second. Set low on purpose: when the
 * estimate is off, the listener hears a sentence twice rather than missing one.
 */
const HEARD_CHARS_PER_SEC = 12;

/**
 * What is left of a line after about `heardSec` seconds of it were heard, from the start of the
 * sentence that was being said. '' when the line was all but finished.
 */
export function restAfter(text: string, heardSec: number): string {
  const sentences = splitSentences(text);
  const heardChars = Math.max(0, heardSec) * HEARD_CHARS_PER_SEC;
  let end = 0;
  for (let i = 0; i < sentences.length; i += 1) {
    const sentence = sentences[i] ?? '';
    end += sentence.length + 1;
    // A sentence that was all but finished is not said again.
    if (heardChars < end - Math.min(12, sentence.length * 0.25)) return sentences.slice(i).join(' ');
  }
  return '';
}

export function splitSentences(text: string, maxLen: number = MAX_SENTENCE_CHARS): string[] {
  const out: string[] = [];
  for (const rawLine of text.split(/[\r\n]+/)) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    let start = 0;
    TERMINATOR.lastIndex = 0;
    for (let m = TERMINATOR.exec(line); m; m = TERMINATOR.exec(line)) {
      const end = m.index + m[0].length;
      if (!endsSentence(line, m.index, end)) continue;
      const sentence = line.slice(start, end).trim();
      if (sentence) out.push(...wrap(sentence, maxLen));
      start = end;
    }
    const tail = line.slice(start).trim();
    if (tail) out.push(...wrap(tail, maxLen));
  }
  return out;
}
