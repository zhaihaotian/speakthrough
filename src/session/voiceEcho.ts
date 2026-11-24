// Word matching for the echo rules of the interviewer's voice (split out of voice.ts): is what the
// microphone heard the loudspeaker repeating the interviewer's line? Pure, no I/O.

/**
 * The microphone hearing the loudspeaker repeats the interviewer's line in order. Heard words
 * count as an echo when at least this share of them lies in runs of ECHO_RUN_WORDS or more words
 * that appear consecutively in the line. Shared small words ("can", "it") do not make an echo.
 */
export const ECHO_SHARE = 0.6;
export const ECHO_RUN_WORDS = 3;

export function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
}

/** How many of `heard`'s words lie in runs of `minRun` or more words that are consecutive in `line`. */
export function wordsInSharedRuns(heard: readonly string[], line: readonly string[], minRun: number): number {
  let covered = 0;
  let i = 0;
  while (i < heard.length) {
    let best = 0;
    for (let j = 0; j < line.length; j += 1) {
      let k = 0;
      while (i + k < heard.length && j + k < line.length && heard[i + k] === line[j + k]) k += 1;
      if (k > best) best = k;
    }
    if (best >= minRun) {
      covered += best;
      i += best;
    } else {
      i += 1;
    }
  }
  return covered;
}

/** Most of `heard` repeats runs of `line`. */
export function repeatsLine(heard: readonly string[], line: readonly string[]): boolean {
  return heard.length >= ECHO_RUN_WORDS && wordsInSharedRuns(heard, line, ECHO_RUN_WORDS) / heard.length >= ECHO_SHARE;
}

/**
 * `heard` (two words or more) is what a loudspeaker's tail carries: a run of the line, or exactly
 * its last words.
 */
export function isTailOf(heard: readonly string[], line: readonly string[]): boolean {
  if (heard.length < 2) return false;
  if (repeatsLine(heard, line)) return true;
  return heard.join(' ') === line.slice(-heard.length).join(' ');
}
