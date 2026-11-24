// The v0.3 wording of the judge pipeline's questions about a failing test: at most two sentences
// each (ACC-m5 / N10), the progress folded into the first one. The iteration-1 path keeps the
// ladders of ../lines.ts. Never "wrong", never the fix, never "what does your code return".

import type { CrashFacts } from '../lines';
import { askFailingInputLine, pointAtBugLine, progressLine, withArticle } from '../lines';
import { questionSentence } from './cues';

/** "raises an IndexError on line 10", "doesn't finish". */
function raises(c: CrashFacts, withLine: boolean): string {
  if (c.type === 'Timeout') return "doesn't finish";
  return withLine && c.line !== null ? `raises ${withArticle(c.type)} on line ${c.line}` : `raises ${withArticle(c.type)}`;
}

/**
 * "Most tests pass now, 11 of 15, but …": the progress and the first sentence as one sentence.
 * `first` starts with a lower-case word meant to follow "but".
 */
function opening(progress: { passed: number; total: number } | null, first: string, alone: string): string {
  if (!progress) return alone;
  return `${progressLine(progress.passed, progress.total).replace(/\.$/, '')}, but ${first}`;
}

/**
 * The crash ladder. Rung 1 names the input, the exception and the line; rung 2 adds the line's
 * text; rung 3 stays on it. `withExpected` names the expected value too.
 */
export function crashLineV3(c: CrashFacts, rung: 1 | 2 | 3, withExpected: boolean): string {
  const expected = withExpected && c.expected !== '';
  if (rung === 1) {
    const what = expected ? `I'd expect ${c.expected}, but your code ${raises(c, true)}` : `your code ${raises(c, true)} there`;
    return `Let's try ${c.input}: ${what}. Can you see why?`;
  }
  if (rung === 2) {
    const where = c.line !== null && c.lineText ? `line ${c.line}, \`${c.lineText}\`,` : 'your code';
    return `On ${c.input}, ${where} ${raises(c, false)}${expected ? `, and I'd expect ${c.expected}` : ''}. What do the values look like there?`;
  }
  const where = c.line === null ? 'your code' : `line ${c.line}`;
  return `Let's stay on ${c.input}. Where does ${where} stop doing what you expect?`;
}

/**
 * The first question about a later, different crash (after a fix): its own wording, so the two
 * crash questions of a session do not sound like one template (ACC-m6), with the progress first.
 */
export function nextCrashLine(
  c: { input: string; expected: string; type: string; line: number | null }, withExpected: boolean,
  progress: { passed: number; total: number } | null = null,
): string {
  const where = c.line === null ? 'your code' : `line ${c.line}`;
  const what = c.type === 'Timeout' ? "doesn't finish" : `raises ${withArticle(c.type)}`;
  const expected = withExpected && c.expected ? `, and I'd expect ${c.expected}` : '';
  const ask = c.line === null ? 'What does your code do with this input?' : 'What does that line do with this input?';
  const first = `${c.input} fails: ${where} ${what}${expected}`;
  return `${opening(progress, first, `Now ${first}`)}. ${ask}`;
}

/** A failing test that did not crash: "Take a look at X: I'd expect Y there." and a question. */
export function pointAtBugV3(input: string, expected: string, progress: { passed: number; total: number } | null): string {
  return `${opening(progress, `for ${input} I'd expect ${expected}`, `Take a look at ${input}: I'd expect ${expected} there`)}. What does your code do?`;
}

/** v0.3 (ACC-m5): the non-crash ladder in at most two sentences, the progress folded in. */
export function failLineV3(line: string, input: string, expected: string, progress: { passed: number; total: number } | null): string {
  if (line === pointAtBugLine(input, expected)) return pointAtBugV3(input, expected, progress);
  if (line === askFailingInputLine(input) && progress) {
    return `${progressLine(progress.passed, progress.total).replace(/\.$/, '')}, so let's try one input. What does your code return for ${input}?`;
  }
  return progress ? `${progressLine(progress.passed, progress.total)} ${questionSentence(line) ?? line}` : line;
}
