// Contextual biasing: technical phrases ('sliding window', 'hash map') that the on-device
// recogniser should prefer over similar-sounding everyday words.

/**
 * Boost is 0–10. Mild on purpose (device-measurements.md, addendum 14:00): at 5 the on-device
 * recogniser wrote a Mandarin sentence as "greedy" and background speech as "greedy bottom up
 * bottom up … infinity"; at 2 and with no boost it wrote nothing for them, and clean English came
 * out the same at 0, 2 and 5. 5 had only been measured as accepted, never as better.
 */
export const PHRASE_BOOST = 2;
export const MAX_PHRASES = 100;

/**
 * Trimmed, de-duplicated (ignoring case) and capped. Anything that is not text is skipped: the
 * phrases of a generated or pasted problem come from a model or a user, not from this code.
 */
export function cleanPhrases(list: readonly string[]): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list as readonly unknown[]) {
    if (typeof raw !== 'string') continue;
    const phrase = raw.replace(/\s+/g, ' ').trim();
    const key = phrase.toLowerCase();
    if (!phrase || seen.has(key)) continue;
    seen.add(key);
    out.push(phrase);
    if (out.length >= MAX_PHRASES) break;
  }
  return out;
}

/** Sets the phrases on a recogniser. Biasing is a bonus: when Chrome refuses, recognition goes on without it. */
export function applyPhrases(rec: SpeechRecognition, phrases: readonly string[]): void {
  if (phrases.length === 0) return;
  try {
    const Phrase = (globalThis as { SpeechRecognitionPhrase?: typeof SpeechRecognitionPhrase }).SpeechRecognitionPhrase;
    if (typeof Phrase !== 'function') return;
    rec.phrases = phrases.map((phrase) => new Phrase(phrase, PHRASE_BOOST));
  } catch (err) {
    console.warn('[speech] contextual phrases were not accepted', err);
  }
}
