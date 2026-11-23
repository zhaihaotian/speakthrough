// Whether an interviewer line that a model wrote carries the candidate's own words or code. Pure.
//
// A model that rewords a line, fits a hint or answers a question sees what the candidate said and
// their code, and may quote them ("Look at how you update last_seen…"). The cloud voice must not
// be given such a line outside cloud mode (CLAUDE.md rule 8): the device voice reads it instead.

/** A run of this many words copied from the candidate is a quote, not a coincidence. */
const QUOTED_RUN = 4;
const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/g;

function wordsOf(text: string): string[] {
  return text.toLowerCase().replace(/[‘’]/g, "'").match(/[\p{L}\p{N}]+(?:'[\p{L}]+)*/gu) ?? [];
}

function runsOf(words: readonly string[], into: Set<string>): Set<string> {
  for (let i = 0; i + QUOTED_RUN <= words.length; i += 1) into.add(words.slice(i, i + QUOTED_RUN).join(' '));
  return into;
}

/**
 * Names in the code that are the candidate's own invention: with an underscore, a digit or a
 * capital inside (`last_seen`, `lastSeen`, `seen2`). Plain words (`left`, `seen`) are ordinary
 * English and say nothing on their own.
 */
export function inventedNames(code: string): Set<string> {
  const names = new Set<string>();
  for (const name of code.match(IDENTIFIER) ?? []) {
    if (name.length < 3) continue;
    if (/_/.test(name.slice(1, -1)) || /\d/.test(name) || /[A-Z]/.test(name.slice(1))) names.add(name.toLowerCase());
  }
  return names;
}

export interface EchoSources {
  /** What the candidate said or typed. */
  said: readonly string[];
  code: string;
  /** Words the interviewer has of its own: the prewritten line, the problem and its notes. */
  known: string;
}

export function quotesCandidate(text: string, sources: EchoSources): boolean {
  const knownWords = new Set(wordsOf(sources.known));
  const knownNames = new Set((sources.known.match(IDENTIFIER) ?? []).map((n) => n.toLowerCase()));
  const names = inventedNames(sources.code);
  for (const token of text.match(IDENTIFIER) ?? []) {
    const name = token.toLowerCase();
    if (names.has(name) && !knownNames.has(name) && !knownWords.has(name)) return true;
  }
  const theirs = new Set<string>();
  for (const line of sources.said) runsOf(wordsOf(line), theirs);
  if (theirs.size === 0) return false;
  const known = runsOf(wordsOf(sources.known), new Set());
  for (const run of runsOf(wordsOf(text), new Set())) {
    if (theirs.has(run) && !known.has(run)) return true;
  }
  return false;
}
