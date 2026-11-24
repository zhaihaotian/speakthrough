// Layer-1 replies of v0.3 that read the facts: about the code (answerCode), "is that okay"
// (checkIdea), "what do you mean" (rephraseLast), an answer about the failing input, and the
// reply-always floor (ensureReply). Pure state changes plus one line each.

import type { CodeFacts } from '@/contracts';
import { speakable, withArticle } from '../lines';
import { agrees } from './cues';
import { isSolid } from './utterance';
import { owe, setPending } from './state';
import type { Dim, State } from './state';
import { statedValue as parseValue, sameValue } from './numbers';
import {
  ASK_COMPLEXITY_REACT, ASK_STEPS, GO_AHEAD_REACT, GO_ON, KEEP_GOING, REASK, SYNTAX_TAIL, WHICH_PART, crashElsewhere,
  failReplyLine, lineIsLine, missingLine, rephraseFor, syntaxLine,
} from './talkLines';
import { act, ask, say, spoke } from './turn';
import type { Turn } from './turn';
import { variant } from './v3state';

export const ENCOURAGE_COOLDOWN_SEC = 180;

export function encourageAllowed(s: State, at: number): boolean {
  const last = s.v3.lastEncourageAt;
  return last === null || at - last >= ENCOURAGE_COOLDOWN_SEC;
}

/**
 * Variants never to use right now: while the failing-input question is open (the candidate's value
 * differs or the code crashed), any line with an agreement word ("Sure, …").
 */
export function bannedNow(s: State, options: readonly string[]): string[] {
  return s.pending === 'failingInput' ? options.filter((o) => agrees(o)) : [];
}

/** Replaces the words of the line this turn already decided (same move, same question). */
export function reword(s: State, t: Turn, line: string): void {
  if (t.out.say === null) return;
  if (s.v3.pendingLine === t.out.say) s.v3.pendingLine = line;
  t.out.say = line;
  s.lastSay = line;
}

/** The crash of the last judged version, when its first failing test raised. */
function lastCrash(s: State): { type: string; message: string; line: number | null } | null {
  const crash = s.v3.lastJudge?.summary.shortestFail?.crash;
  return crash ? { type: crash.type, message: crash.message, line: crash.line } : null;
}

/** "Line 11", "my code", "is this syntax right": answered from the facts, never deflected. */
export function answerCode(s: State, t: Turn, facts: CodeFacts): void {
  const syntax = facts.syntax;
  if (syntax && syntax.ok === false) {
    const message = speakable(syntax.message, 120) ?? 'invalid syntax';
    say(s, t, 'answerCode', syntaxLine(syntax.line, message, variant(s.v3, 'syntaxTail', SYNTAX_TAIL)), 'none');
    return;
  }
  const crash = lastCrash(s);
  const named = facts.lines[0];
  if (named) {
    const parts = [lineIsLine(named.line, speakable(named.text, 120) ?? '', syntax ? syntax.ok : null)];
    parts.push(crash ? crashElsewhere(crash.line, crash.type) : WHICH_PART);
    say(s, t, 'answerCode', parts.join(' '), 'none');
    return;
  }
  if (facts.missingLines.length > 0) {
    say(s, t, 'answerCode', missingLine(facts.codeLines), 'none');
    return;
  }
  if (crash) {
    const where = crash.line === null ? '' : ` on line ${crash.line}`;
    const ask2 = crash.type === 'IndexError' ? 'What could be out of range there?' : 'What could cause that there?';
    const line = crash.type === 'Timeout'
      ? `The last test run didn't finish${where}. What could keep it running?`
      : `The last test run crashed${where} with ${withArticle(crash.type)}. ${ask2}`;
    say(s, t, 'answerCode', line, 'none');
    return;
  }
  if (syntax?.ok) {
    say(s, t, 'answerCode', `Python reads your code fine. ${WHICH_PART}`, 'none');
    return;
  }
  say(s, t, 'answerCode', 'Which line do you mean?', 'none');
}

/** Asks for whatever part of the complexity is missing, with a reaction first. */
export function askComplexityReact(s: State, t: Turn): void {
  const missing: Dim[] = (['time', 'space'] as const).filter((dim) => s.claims[dim] === null);
  for (const dim of missing) owe(s, dim, t.at);
  if (s.phase === 'discussing') {
    s.complexityAskedBeforeCoding = true;
    if (s.gate === null && isSolid(s.approach)) s.gate = s.approach?.quality === 'optimal' ? 'goAhead' : 'push';
  }
  if (missing.length === 2) {
    ask(s, t, 'askComplexity', variant(s.v3, 'askComplexityReact', ASK_COMPLEXITY_REACT, s.v3.recent), 'complexity', 'none');
    return;
  }
  const part = missing[0] === 'space' ? 'spaceComplexity' : 'timeComplexity';
  const options = REASK[part] ?? [];
  ask(s, t, 'askComplexity', variant(s.v3, part, options, s.v3.recent), part, 'none');
}

/** "Is that okay?" after describing an idea. Never "up to you", "Assume" or "What do you think". */
export function checkIdea(s: State, t: Turn): void {
  const agreed = s.checklist.approach !== undefined || isSolid(s.approach);
  if (!agreed) {
    ask(s, t, 'react', variant(s.v3, 'askSteps', ASK_STEPS, s.v3.recent), 'approach', 'none');
    return;
  }
  const working = s.phase === 'discussing' || s.phase === 'coding';
  if (working && (s.claims.time === null || s.claims.space === null)) {
    askComplexityReact(s, t);
    return;
  }
  if (s.phase === 'discussing') {
    s.gate = null;
    setPending(s, null, t.at);
    if (s.approach?.quality === 'optimal' && !s.goAheadFor.includes('optimal')) s.goAheadFor.push('optimal');
    say(s, t, 'goAhead', variant(s.v3, 'goAheadReact', GO_AHEAD_REACT, s.v3.recent, bannedNow(s, GO_AHEAD_REACT)), 'none');
    return;
  }
  if (s.phase === 'coding') {
    say(s, t, 'goAhead', variant(s.v3, 'keepGoing', KEEP_GOING, s.v3.recent, bannedNow(s, KEEP_GOING)), 'none');
    return;
  }
  say(s, t, 'ack', variant(s.v3, 'goOn', GO_ON, s.v3.recent), 'none');
}

/** "What do you mean?": a plainer wording of the open question, or the last line again, slower. */
export function rephraseLast(s: State, t: Turn): void {
  const plain = s.pending ? rephraseFor(s.pending, s.judge.failInput) : null;
  if (plain && plain !== s.lastSay) {
    say(s, t, 'rephraseLast', plain, 'none');
    return;
  }
  const last = s.v3.lastSpokenLine ?? s.lastSay;
  if (last) {
    t.out.move = 'rephraseLast';
    t.out.say = last;
    t.out.rephrase = 'none';
    t.out.replayRate = 0.85;
    s.lastLineAt = t.at;
    return;
  }
  act(s, t, 'repeat');
  t.out.replayRate = 0.85;
}

/**
 * Their answer about the failing input: acknowledge the value, say what actually happens (the
 * crash on its line), and ask a question. The question stays open for the next answer.
 */
export function failingReply(s: State, t: Turn, given: string | null): void {
  const fail = s.v3.lastJudge?.summary.shortestFail;
  if (!fail) {
    setPending(s, null, t.at);
    say(s, t, 'ack', variant(s.v3, 'goOn', GO_ON, s.v3.recent), 'none');
    return;
  }
  const value = given;
  s.v3.failAnswers += 1;
  const crash = fail.crash ?? null;
  const line = failReplyLine({
    input: s.judge.failInput ?? fail.input,
    expected: fail.expected,
    value,
    valueMatches: value !== null && sameValue(value, fail.expected),
    crash: crash ? { type: crash.type, line: crash.line, lineText: crash.lineText } : null,
    rung: Math.min(2, s.v3.failAnswers),
  });
  const answers = s.v3.failAnswers;
  ask(s, t, 'probe', line, 'failingInput', 'none');
  s.v3.failAnswers = answers;
}

/** The value the candidate says their code returns: the brain's reading, else the number parser. */
export function valueOf(text: string, fromBrain: string | null | undefined): string | null {
  if (typeof fromBrain === 'string' && fromBrain.trim() !== '') return fromBrain.trim();
  return parseValue(text);
}

/**
 * The floor of reply-always: a turn that must be answered is never met with silence. Asks the
 * open question again when the turn answered it without settling it; otherwise a short go-on.
 */
export function ensureReply(s: State, t: Turn, answered: boolean): void {
  if (spoke(t) || t.out.effects.some((e) => e === 'judge' || e === 'answerQuestion' || e === 'finish' || e === 'pickFollowUp')) return;
  // A reply is owed: the interviewer answers instead of offering the "Ask the interviewer?" chip.
  t.out.askChip = false;
  const pending = s.pending;
  const options = pending && answered ? REASK[pending] : undefined;
  if (pending && options && options.length > 0) {
    say(s, t, 'react', variant(s.v3, `reask:${pending}`, options, s.v3.recent), 'none');
    return;
  }
  if (s.judge.waitingSince !== null) {
    say(s, t, 'ack', 'Okay. The tests are still running.', 'none');
    return;
  }
  say(s, t, 'ack', variant(s.v3, 'goOn', GO_ON, s.v3.recent), 'none');
}
