// Layer-1 replies of v0.3 that read the facts: about the code (answerCode), "is that okay"
// (checkIdea), "what do you mean" (rephraseLast), an answer about the failing input, and the
// reply-always floor (ensureReply). Pure state changes plus one line each.

import type { CodeFacts, UtteranceCategory } from '@/contracts';
import { speakable } from '../lines';
import { agrees, questionSentence, sameQuestion, wrapsUp } from './cues';
import { isSolid } from './utterance';
import { isComplexityAsk, owe, setPending } from './state';
import type { Dim, State } from './state';
import { statedValue as parseValue, sameValue } from './numbers';
import {
  ASK_COMPLEXITY_REACT, ASK_STEPS, GO_AHEAD_REACT, GO_ON, KEEP_GOING, PARK_LINES, REASK, SYNTAX_TAIL, WHICH_PART, WHICH_PART_AGAIN,
  crashElsewhere, failReplyLine, lastCrashLine, lineIsLine, missingLine, rephraseFor, staleCrashLine, syntaxLine,
} from './talkLines';
import type { FailReply } from './talkLines';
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

/** "this line", "your line" (a translated 你的 line): the turn points at a line without a number. */
export const DEICTIC_LINE = /\b(this|that|the same|my|your) line\b(?!\s*\d)/i;

/** The interviewer's last three lines (decided and not dropped) and the last one played. */
function lastLines(s: State): string[] {
  return [...s.v3.recent.slice(-3), s.lastSay, s.v3.lastSpokenLine].filter((l): l is string => l !== null);
}

/**
 * Never the same question sentence back to back (ACC-m2), nor one of the last three lines (ACC-m1,
 * N5): a reply whose question repeats one asks which part they mean instead.
 */
function notAgain(s: State, line: string): string {
  const last = lastLines(s);
  const asked = questionSentence(line);
  if (asked === null || !last.some((l) => sameQuestion(line, l))) return line;
  const fallback = last.some((l) => sameQuestion(WHICH_PART, l)) ? WHICH_PART_AGAIN : WHICH_PART;
  return `${line.slice(0, line.lastIndexOf(asked))}${fallback}`.trim();
}

/**
 * "Line 11", "my code", "is this syntax right": answered from the facts, never deflected. At most
 * two sentences (ACC-m5). A crash from a run before the last edit is said to be that (decision 6).
 */
export function answerCode(s: State, t: Turn, facts: CodeFacts, text = ''): void {
  const syntax = facts.syntax;
  const reply = (line: string): void => say(s, t, 'answerCode', notAgain(s, line), 'none');
  const lastCode = s.lastMove === 'answerCode' ? s.v3.lastCodeLine : null;
  s.v3.lastCodeLine = null;
  if (syntax && syntax.ok === false) {
    const message = speakable(syntax.message, 120) ?? 'invalid syntax';
    reply(syntaxLine(syntax.line, message, variant(s.v3, 'syntaxTail', SYNTAX_TAIL)));
    return;
  }
  const crash = lastCrash(s);
  const stale = facts.changedSinceJudge;
  const named = facts.lines[0];
  if (named) {
    s.v3.lastCodeLine = { line: named.line, text: named.text };
    const first = lineIsLine(named.line, speakable(named.text, 120) ?? '', syntax ? syntax.ok : null);
    const tail = crash ? (stale ? staleTail(s, crash) : crashElsewhere(crash.line, crash.type)) : WHICH_PART;
    reply(`${first} ${tail}`);
    return;
  }
  if (lastCode && facts.missingLines.length === 0 && DEICTIC_LINE.test(text)) {
    // "Is there something wrong with this line?" right after talking about line 11: line 11.
    s.v3.lastCodeLine = lastCode;
    const first = syntax?.ok ? `Python reads line ${lastCode.line} fine.` : `That is line ${lastCode.line}.`;
    reply(`${first} ${WHICH_PART}`);
    return;
  }
  if (facts.missingLines.length > 0) {
    reply(missingLine(facts.codeLines));
    return;
  }
  if (crash) {
    reply(stale ? staleTail(s, crash) : lastCrashLine(crash.line, crash.type, false));
    return;
  }
  if (syntax?.ok) {
    reply(`Python reads your code fine. ${WHICH_PART}`);
    return;
  }
  reply('Which line do you mean?');
}

/**
 * The crash belongs to code edited since (decision 6): say so and offer a new run, never a quiz
 * about the old run. The other wording when the first one was just said.
 */
function staleTail(s: State, crash: { type: string; line: number | null }): string {
  const line = staleCrashLine(crash.line, crash.type);
  return lastLines(s).some((l) => sameQuestion(l, line)) ? staleCrashLine(crash.line, crash.type, true) : line;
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
export function failingReply(s: State, t: Turn, given: string | null, stale = false): void {
  const fail = s.v3.lastJudge?.summary.shortestFail;
  if (!fail) {
    setPending(s, null, t.at);
    say(s, t, 'ack', variant(s.v3, 'goOn', GO_ON, s.v3.recent), 'none');
    return;
  }
  const value = given;
  s.v3.failAnswers += 1;
  const crash = fail.crash ?? null;
  const reply: FailReply = {
    input: s.judge.failInput ?? fail.input,
    expected: fail.expected,
    value,
    valueMatches: value !== null && sameValue(value, fail.expected),
    crash: crash ? { type: crash.type, line: crash.line, lineText: crash.lineText } : null,
    rung: Math.min(2, s.v3.failAnswers),
    stale,
  };
  const line = failReplyLine(reply);
  const answers = s.v3.failAnswers;
  // The old run was already put to them in these words: the other wording (N5), else "which part".
  const again = stale && lastLines(s).some((l) => sameQuestion(l, line));
  const fresh = again ? failReplyLine({ ...reply, again: true }) : line;
  ask(s, t, 'probe', notAgain(s, fresh), 'failingInput', 'none');
  s.v3.failAnswers = answers;
}

/** The value the candidate says their code returns: the brain's reading, else the number parser. */
export function valueOf(text: string, fromBrain: string | null | undefined): string | null {
  if (typeof fromBrain === 'string' && fromBrain.trim() !== '') return fromBrain.trim();
  return parseValue(text);
}

/** Talk about the solution that does not state a complexity yet: the explanation goes on. */
const STILL_EXPLAINING: readonly UtteranceCategory[] = ['answer', 'thinking', 'approach', 'tracing', 'edgeCase', 'complexity'];

/**
 * The floor of reply-always: a turn that must be answered is never met with silence. Asks the
 * open question again when the turn answered it without settling it; otherwise a short go-on.
 */
export function ensureReply(
  s: State, t: Turn, answered: boolean, effective: UtteranceCategory | null = null, text = '',
): void {
  if (spoke(t) || t.out.effects.some((e) => e === 'judge' || e === 'answerQuestion' || e === 'finish' || e === 'pickFollowUp')) return;
  // A reply is owed: the interviewer answers instead of offering the "Ask the interviewer?" chip.
  t.out.askChip = false;
  const pending = s.pending;
  if (s.v3.parkOwed && pending === null && (s.phase === 'discussing' || s.phase === 'coding')) {
    // The parking line was dropped: they still need to hear that the question waits for the code.
    s.v3.parkOwed = false;
    say(s, t, 'ack', variant(s.v3, 'parkComplexity', PARK_LINES, s.v3.recent), 'none');
    return;
  }
  const explaining = effective !== null && STILL_EXPLAINING.includes(effective) && !wrapsUp(text);
  if (answered && isComplexityAsk(pending) && explaining && !s.v3.complexityGoOn) {
    // Still explaining, no complexity in it yet (ACC-M1): let them go on once; the question stays
    // open. A second non-answer gets the re-ask (decision 4's second ask), then the parking line.
    s.v3.complexityGoOn = true;
    say(s, t, 'ack', variant(s.v3, 'goOn', GO_ON, s.v3.recent), 'none');
    return;
  }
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
