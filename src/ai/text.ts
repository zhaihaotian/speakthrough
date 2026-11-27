// Small text helpers for reading model answers (output checks). Input is English that went through
// speech recognition: punctuation and capitals are unreliable, so matching runs on a flattened form.

/** Lowercase, straight apostrophes, everything except letters, digits and apostrophes → one space. */
function flat(text: string): string {
  return text.toLowerCase().replace(/[‘’`]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function words(text: string): string[] {
  const f = flat(text);
  return f ? f.split(' ') : [];
}

/** Splits on sentence punctuation. Unpunctuated speech is one sentence. */
export function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

/** At most `max` sentences from the start. */
export function firstSentences(text: string, max: number): string {
  return sentences(text).slice(0, max).join(' ');
}

/** "the answer" → "The answer." */
export function asSentence(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  if (!t) return '';
  const capital = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?…"”')\]]$/.test(capital) ? capital : `${capital}.`;
}

/** Letters and digits only, lowercase: for "is this the same text, ignoring punctuation". */
export function squash(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** True when the text talks about accent or pronunciation, which the English coach never does. */
export function mentionsAccent(text: string): boolean {
  return /\baccent|pronunciation|pronounc|mispronounc/i.test(text);
}
