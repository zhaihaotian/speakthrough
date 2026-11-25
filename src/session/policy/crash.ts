// The crash-aware ladder after the judge (v0.3). A test that raised is named for what it is: the
// input, the exception and the line (from the judged code), then a question. Never "what does your
// code return", never the fix. A different failure after a fix opens with the progress.

import type { JudgeSummary } from '@/contracts';
import { crashLine, progressLine, speakable } from '../lines';
import type { CrashFacts } from '../lines';
import { ladderStep } from './pipeline';
import { crashLineV3, nextCrashLine } from './crashLines';
import { timeAllows } from './state';
import type { State } from './state';
import { ask } from './turn';
import type { Turn } from './turn';

/** The first failing test's crash, when the summary carries one. */
export function crashOf(r: JudgeSummary | null | undefined): CrashFacts | null {
  const fail = r?.shortestFail;
  const crash = fail?.crash;
  if (!fail || !crash) return null;
  const input = speakable(fail.input, 80);
  if (!input) return null;
  return {
    input,
    expected: speakable(fail.expected, 60) ?? '',
    type: crash.type,
    line: crash.line,
    lineText: crash.lineText === null ? null : speakable(crash.lineText, 120),
  };
}

/** The progress to name when this is a new failure and more tests pass than before; else null. */
export function progressOf(s: State, r: JudgeSummary, n: number): { passed: number; total: number } | null {
  const before = s.v3.prevPassed;
  if (n !== 1 || before === null || r.passed <= before || r.total <= 0) return null;
  return { passed: r.passed, total: r.total };
}

/** "Most tests pass now, 11 of 15. " when this is a new failure and more tests pass than before. */
export function progressPrefix(s: State, r: JudgeSummary, n: number): string {
  const p = progressOf(s, r, n);
  return p ? `${progressLine(p.passed, p.total)} ` : '';
}

/** Asks about a crashed failing test. False when the failure is not a crash (the old ladder then speaks). */
export function askAboutCrash(s: State, t: Turn, r: JudgeSummary, input: string, n: number): boolean {
  const crash = crashOf(r);
  if (!crash) return false;
  const facts: CrashFacts = { ...crash, input };
  // Collaborative interviewers, and everyone with little time left, name the expected value too.
  const withExpected = !s.cfg.strict || !timeAllows(s, t.at);
  // A later, different crash gets its own first wording (ACC-m6): two crash questions in one
  // session must not sound like one template.
  const asked = s.v3.uses.crashFirst ?? 0;
  // v0.3: at most two sentences a line (ACC-m5), the progress folded into the first one.
  const rung = s.v3.on ? crashLineV3 : crashLine;
  const progress = progressOf(s, r, n);
  // A later crash, or one after progress, gets the second wording with the progress folded in.
  const later = asked > 0 || progress !== null;
  const first = later ? nextCrashLine(facts, withExpected, progress) : rung(facts, 1, withExpected);
  const ladder = [first, rung(facts, 2, withExpected), rung(facts, 3, withExpected)];
  const index = ladderStep(s, ladder, n);
  if (index === 0) s.v3.uses.crashFirst = asked + 1;
  const line = ladder[index] ?? rung(facts, 1, withExpected);
  const move = index === 0 && !withExpected ? 'askFailingInput' : 'pointAtBug';
  // v0.3: a later rung stays two sentences; the progress was told with the first one (wave 10).
  const folded = (index === 0 && later) || s.v3.on;
  ask(s, t, move, (folded ? '' : progressPrefix(s, r, n)) + line, 'failingInput', 'none');
  return true;
}
