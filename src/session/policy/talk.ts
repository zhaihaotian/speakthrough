// Layer-1 replies of v0.3 that read the facts: about the code (answerCode), "is that okay"
// (checkIdea), "what do you mean" (rephraseLast), an answer about the failing input, and the
// reply-always floor (ensureReply). Pure state changes plus one line each.

import type { CodeFacts, UtteranceCategory } from '@/contracts';
import { speakable } from '../lines';
import { agrees, normalise, questionSentence, sameLine, sameQuestion, wordCount, wrapsUp } from './cues';
import { isSolid } from './utterance';
import { complexityBlocked } from './parking';
import { isComplexityAsk, owe, setPending } from './state';
import type { Dim, State } from './state';
import { statedValue as parseValue, sameValue } from './numbers';
import {
  ASK_COMPLEXITY_REACT, ASK_STEPS, BY_HAND, DIAGNOSED, GO_AHEAD_FIX, GO_AHEAD_REACT, GO_ON, HINT_USE_CODE, HINT_USE_PLAN, KEEP_GOING, PARK_LINES, REASK, SYNTAX_TAIL, WHICH_PART,
  THAT_INPUT, WHICH_PART_AGAIN, complexityShort, crashElsewhere, failReplyForms, lastCrashLine, lineIsLine, missingLine, rephraseFor,
  staleCrashLine, syntaxLine,
} from './talkLines';
import type { FailReply } from './talkLines';
import { PARAPHRASE_DEFAULT, SIMPLEST_READING, UP_TO_YOU_MEANT, paraphraseFor } from './flowLines';

/** "Say that again", "repeat that": they ask to hear the line again, not what it meant. */
const HEAR_AGAIN = /\b(?:say (?:that|it) again|repeat (?:that|it)|one more time|once more)\b/i;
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
  // Wave 6, decision 6: never the same line twice. With both "which part" lines said lately, a
  // concrete step with no question in it.
  const fallback = [WHICH_PART, WHICH_PART_AGAIN].find((q) => !last.some((l) => sameQuestion(q, l))) ?? BY_HAND;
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

/**
 * "What do you mean?": a plainer wording of the open question. It never gets the sentence it asks
 * about again (wave 9, decision 3): after the "simplest reading" line, what that line meant; else a
 * short paraphrase built from the line's move. The last line again, slower, only when they asked to
 * hear it again ("say that again").
 */
export function rephraseLast(s: State, t: Turn, text = ''): void {
  const last = s.v3.lastSpokenLine ?? s.lastSay;
  const fresh = (line: string | null): line is string => line !== null && line !== s.lastSay && !(last !== null && sameLine(last, line));
  if (last !== null && SIMPLEST_READING.test(last) && fresh(UP_TO_YOU_MEANT)) {
    say(s, t, 'rephraseLast', UP_TO_YOU_MEANT, 'none');
    return;
  }
  const plain = s.pending ? rephraseFor(s.pending, s.judge.failInput) : null;
  if (fresh(plain)) {
    say(s, t, 'rephraseLast', plain, 'none');
    return;
  }
  const own = HEAR_AGAIN.test(text) ? null : [paraphraseFor(s.lastMove), ...PARAPHRASE_DEFAULT].find(fresh);
  if (own) {
    say(s, t, 'rephraseLast', own, 'none');
    return;
  }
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
export function failingReply(s: State, t: Turn, given: string | null, stale = false, text = ''): void {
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
  const answers = s.v3.failAnswers;
  if (crash?.type === 'IndexError' && !stale && value === null && NAMES_RANGE.test(text)) {
    // They named the crash ("the array is one too short"): no quiz about it, the next step.
    ask(s, t, 'probe', variant(s.v3, 'diagnosed', DIAGNOSED, lastLines(s)), 'failingInput', 'none');
    s.v3.failAnswers = answers;
    return;
  }
  const next = crash?.type === 'IndexError' && !stale && value === null ? afterDiagnosis(s) : null;
  if (next !== null) {
    // The range problem was named in the last turns (review m6): the next step, not its index again.
    ask(s, t, 'probe', next, 'failingInput', 'none');
    s.v3.failAnswers = answers;
    return;
  }
  const line = shortFailReply(s, reply);
  // The old run was already put to them in these words: the other wording (N5), else "which part".
  const again = stale && lastLines(s).some((l) => sameQuestion(l, line));
  const fresh = again ? shortFailReply(s, { ...reply, again: true }) : line;
  ask(s, t, 'probe', notAgain(s, fresh), 'failingInput', 'none');
  s.v3.failAnswers = answers;
}

/**
 * After a diagnosis line said lately, the next rung: the other way to ask for the change, then the
 * input by hand, then a go-ahead. Null when no diagnosis was said lately, or every rung was.
 */
function afterDiagnosis(s: State): string | null {
  const last = lastLines(s).map(normalise);
  if (!DIAGNOSED.some((l) => last.includes(normalise(l)))) return null;
  return [...DIAGNOSED, BY_HAND, ...GO_AHEAD_FIX].find((l) => !last.includes(normalise(l))) ?? null;
}

/** "The array is one too short", "out of range": the candidate names an index past the end. */
const NAMES_RANGE = /\b(?:too (?:short|small)|out of (?:range|bounds)|past the end|off by one|index ?error|not (?:long|big) enough|one (?:more|less|short|too)|(?:one|an?) extra)\b/i;

/** The line names this crash: its exception type and its line. */
function sameCrash(line: string, crash: FailReply['crash']): boolean {
  if (crash === null) return false;
  const where = crash.line === null ? true : new RegExp(`\\bline ${crash.line}\\b`, 'i').test(line);
  return where && (crash.type === 'Timeout' ? /\bdoesn't finish\b/.test(line) : line.includes(crash.type));
}

/** About 25 words at most: a spoken reply longer than that is hard to follow (wave-5 check m9). */
export const FAIL_REPLY_MAX_WORDS = 25;

/**
 * The failing-input reply in the fullest form that is short enough, does not quote a line already
 * quoted in the last two interviewer lines (m9), and is not the line said last (decision 6).
 */
function shortFailReply(s: State, reply: FailReply): string {
  const recent = [...s.v3.recent.slice(-2), s.v3.lastSpokenLine].filter((l): l is string => l !== null);
  const lineText = reply.crash?.lineText?.trim() ?? '';
  const quoted = lineText !== '' && recent.some((l) => l.includes(lineText));
  const last = [s.lastSay, s.v3.lastSpokenLine].filter((l): l is string => l !== null).map(normalise);
  const inputSaid = recent.some((l) => l.includes(reply.input));
  const crashSaid = reply.crash !== null && recent.some((l) => sameCrash(l, reply.crash));
  const all = failReplyForms({ ...reply, rung: quoted ? 1 : reply.rung })
    .filter((f) => !last.includes(normalise(f)) && (inputSaid || !f.includes(` ${THAT_INPUT} `)));
  // Not the same crash sentence again and again (M3): once said lately, the forms without it first.
  const forms = crashSaid ? [...all.filter((f) => !sameCrash(f, reply.crash)), ...all.filter((f) => sameCrash(f, reply.crash))] : all;
  const fits = forms.find((f) => wordCount(f) <= FAIL_REPLY_MAX_WORDS);
  return fits ?? forms[forms.length - 1] ?? failReplyForms(reply)[0] ?? '';
}

/** The value the candidate says their code returns: the brain's reading, else the number parser. */
export function valueOf(text: string, fromBrain: string | null | undefined): string | null {
  if (typeof fromBrain === 'string' && fromBrain.trim() !== '') return fromBrain.trim();
  return parseValue(text);
}

/**
 * The answer to an open question (wave 6 decision 3, wave 8 decision 2), when no brain words are
 * used: after a hint, how they would use it. With code in the editor or the complexity question
 * parked, they are at work: a short go-ahead, never the plan question or the parking line again
 * (review M2). Else a short acknowledgement and the next goal's question, or a go-on. This reply
 * opens no new owed window (`t.answersOpen`): one level, no chain of questions.
 */
function ackAndNext(s: State, t: Turn): void {
  t.answersOpen = true;
  const working = s.phase === 'discussing' || s.phase === 'coding';
  if (s.v3.brainAsked?.move === 'hint') {
    say(s, t, 'react', s.everEdited ? HINT_USE_CODE : HINT_USE_PLAN, 'none');
    return;
  }
  if (working && (s.everEdited || complexityBlocked(s))) {
    say(s, t, 'ack', variant(s.v3, 'goAheadFix', GO_AHEAD_FIX, s.v3.recent), 'none');
    return;
  }
  if (s.phase === 'discussing' && !s.checklist.approach && s.approach === null) {
    ask(s, t, 'react', variant(s.v3, 'reaskApproach', REASK.approach ?? [], s.v3.recent), 'approach', 'none');
    return;
  }
  if (working && isSolid(s.approach) && (s.claims.time === null || s.claims.space === null)) {
    askComplexityReact(s, t);
    return;
  }
  say(s, t, 'ack', variant(s.v3, 'goOn', GO_ON, s.v3.recent), 'none');
}

/** Talk about the solution that does not state a complexity yet: the explanation goes on. */
const STILL_EXPLAINING: readonly UtteranceCategory[] = ['answer', 'thinking', 'approach', 'tracing', 'edgeCase', 'complexity'];

/**
 * The floor of reply-always: a turn that must be answered is never met with silence. Asks the
 * open question again when the turn answered it without settling it; otherwise a short go-on.
 */
export function ensureReply(
  s: State, t: Turn, answered: boolean, effective: UtteranceCategory | null = null, text = '', afterBrainQuestion = false,
): void {
  if (spoke(t) || t.out.effects.some((e) => e === 'judge' || e === 'answerQuestion' || e === 'finish' || e === 'pickFollowUp')) return;
  // A reply is owed: the interviewer answers instead of offering the "Ask the interviewer?" chip.
  t.out.askChip = false;
  const pending = s.pending;
  if (afterBrainQuestion && pending === null) {
    ackAndNext(s, t);
    return;
  }
  if (s.v3.parkOwed && pending === null && (s.phase === 'discussing' || s.phase === 'coding')) {
    // The parking line was dropped: they still need to hear that the question waits for the code.
    s.v3.parkOwed = false;
    say(s, t, 'ack', variant(s.v3, 'parkComplexity', PARK_LINES, s.v3.recent), 'none');
    return;
  }
  const explaining = effective !== null && STILL_EXPLAINING.includes(effective) && !wrapsUp(text);
  if (answered && isComplexityAsk(pending) && pending !== null && explaining && !s.v3.complexityGoOn) {
    // Still explaining, no complexity in it yet (ACC-M1): the question stays open. The explanation
    // may have talked into it, so it is asked again, short, never "Okay, go on." (wave 7, decision 3).
    // That is the second ask; a further non-answer gets the parking line (capComplexity).
    s.v3.complexityGoOn = true;
    say(s, t, 'react', complexityShort(pending), 'none');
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
