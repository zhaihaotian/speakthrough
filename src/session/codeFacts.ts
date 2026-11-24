// ITER2-STUB(runner): v0.3 code facts for one turn and the hearing/recogniser vocabulary
// (docs/briefs/iter2/runner.md). Pure functions: no clock, no runner calls. The runner package owns
// this file this iteration; the session controller calls it. Neutral until built: no line
// references, the problem's own speech phrases as the vocabulary.

import type { CodeFacts, PublicProblem, SyntaxCheck } from '@/contracts';

/**
 * Line numbers a turn names, in the order named, without repeats, at most 3: "line 11",
 * "line 11th", "11th line", "line eleven", "lines 10 and 11", "line ten to twelve" (the ends only).
 */
export function parseLineRefs(text: string): number[] {
  void text;
  return [];
}

/**
 * CodeFacts for one turn: the named lines as they are in `code` NOW (trimmed of trailing spaces,
 * at most 120 characters), the named lines that do not exist, the syntax check the session ran
 * (null when it took over 300 ms or the runner was not ready), the line count, and whether `code`
 * differs from the last judged code (true when nothing was judged yet).
 */
export function buildCodeFacts(args: { text: string; code: string; judgedCode: string | null; syntax: SyntaxCheck | null }): CodeFacts {
  const body = args.code.replace(/\n$/, '');
  return {
    lines: [],
    missingLines: [],
    syntax: args.syntax,
    codeLines: body === '' ? 0 : body.split('\n').length,
    changedSinceJudge: args.judgedCode === null || args.judgedCode !== args.code,
  };
}

/**
 * Words to listen for, at most 80, most useful first (hearTurn `vocabulary` and
 * SpeechInput.setPhrases): problem nouns from the statement and `entry` (coins, amount), parameter
 * and function names, identifiers in `code`, the problem's `speechPhrases`, and spoken DSA forms
 * ("dp of i", "dp zero", "minus one", "line one" … "line forty", "index", "array", "IndexError",
 * "time complexity", "O of n").
 */
export function buildVocabulary(problem: PublicProblem, code: string): string[] {
  void code;
  return problem.speechPhrases.slice(0, 80);
}
