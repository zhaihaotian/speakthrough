// The policy's guards on the brain's words (split out of supervise.ts in wave 10): why accepted-
// looking words cannot be used for this turn. Pure: they read the state, never change it.

import type { BrainVerdict, CodeFacts, TurnBrief } from '@/contracts';
import { leaveFollowUpLine } from '../lines';
import { agrees, dangling, questionSentence, roleConfusion, sameLine, sameQuestion, sentenceCount, statesFix, wordCount } from './cues';
import { GO_ON_SHORT, syntaxHead } from './talkLines';
import { asksAboutComplexity, complexityBlocked } from './parking';
import { sameValue } from './numbers';
import { isComplexityAsk } from './state';
import type { State } from './state';
import { ENCOURAGE_COOLDOWN_SEC, valueOf } from './talk';

export const MAX_SENTENCES = 2;
export const MAX_WORDS = 35;

/** Numbers, quoted code and line references of a mandatory line: the brain's wording must keep them all. */
function anchors(line: string): string[] {
  const out = new Set<string>();
  for (const m of line.matchAll(/`[^`]+`/g)) out.add(m[0].slice(1, -1).toLowerCase());
  for (const m of line.matchAll(/-?\d+(?:[.,]\d+)*/g)) out.add(m[0]);
  return [...out];
}

/**
 * "Sounds good, go ahead" while the complexity was asked for and no time was stated (lead decision
 * 4): agreement with something nobody said. Also while coding (a fix after a failed run).
 */
function praisesUnstatedComplexity(s: State, v: BrainVerdict, words: string): boolean {
  if ((s.phase !== 'discussing' && s.phase !== 'coding') || s.claims.time !== null) return false;
  // Also asked after an earlier "I'm done" whose question was then dropped (wave 9: the pipeline
  // remembers it asked, so the go-ahead would still agree with a complexity nobody stated).
  const asked = s.complexityAskedBeforeCoding || s.v3.complexityAsks > 0 || s.v3.complexityAsksAfter > 0
    || isComplexityAsk(s.pending) || s.gate !== null || s.askedAfterDone.time || s.askedAfterDone.space;
  // Wave 10 (the hybrid random sessions): while coding, a go-ahead move with no time claim also
  // follows a complexity question whose line was dropped ("That's okay, you're close." as goAhead).
  if (v.intent === 'goAhead' && (asked || s.phase === 'coding')) return true;
  if (!asked) return false;
  // "Go ahead and walk me through it" invites more talk; only a go-ahead to code is agreement.
  const goAhead = v.intent === 'goAhead' || /\bgo ahead\b(?! and (?:walk|explain|tell|describe|trace|think|finish|continue|run|test|try|check))/i.test(words);
  return goAhead && /\b(good|great|sounds|makes sense|works|right|yes|sure|fine|perfect)\b/i.test(words);
}

/** "How would you change it?", "Where would you change it?", "So what would you do to fix it?" (review m2). */
function asksForChange(words: string): boolean {
  const asked = questionSentence(words);
  return asked !== null && /\b(?:change|fix)\b/i.test(asked) && /\b(?:what|how|where|which)\b/i.test(asked)
    && /\b(?:you|your)\b/i.test(asked);
}

const RUN_IT_WORDS = /\bgo ahead(?:,)? (?:and )?(?:run|test)\b|\brun (?:it|the tests|your code)\b/i;

/** The tests are running now, or their last run was on the code as it is (N10). */
export function testsAlreadyRan(s: State, facts: CodeFacts): boolean {
  if (s.judge.waitingSince !== null) return true;
  const last = s.v3.lastJudge?.summary;
  return !!last && !facts.changedSinceJudge && last.error === null;
}

/**
 * A question about the last run's crash after the code was edited (lead decision 6, wave 5): the
 * crash may be named as the last run's, and a new run offered, but not quizzed.
 */
function quizzesStaleCrash(s: State, facts: CodeFacts, words: string): boolean {
  const crash = s.v3.lastJudge?.summary.shortestFail?.crash;
  if (!crash || !facts.changedSinceJudge) return false;
  const asked = questionSentence(words);
  if (asked === null || /\b(?:re-?)?run (?:it|them|the tests|your code)\b/i.test(asked)) return false;
  const aboutLine = crash.line !== null && new RegExp(`\\bline ${crash.line}\\b`, 'i').test(asked);
  return aboutLine || asked.includes(crash.type) || /\b(?:that|the last) run\b/i.test(asked);
}

/**
 * "Sure. Every coin value is a positive integer." to "are negative coins allowed": a yes-word in
 * front of a fact that says no or only (wave 8 decision 8, wave 8b review m-3). Layer 1 says it plainly.
 */
function yesBeforeNo(words: string): boolean {
  return /^\s*(?:sure|of course|yes|yeah|yep|right|correct|absolutely|certainly)\s*[,.!]/i.test(words)
    && /\b(?:not|never|positive|only|cannot|can't|isn't|aren't|won't|doesn't|don't)\b/i.test(words);
}

/** Every reason `guardReason` can give (wave 10b: each has a phrase in unansweredWhy.ts). */
export const GUARD_REASONS = [
  'may not speak', 'turn cut off mid-sentence', 'tests already ran', 'quizzes a crash the edit removed',
  'says wrong', 'asks for the fix they stated', 'role confusion', 'syntax error not named',
  'agrees with a value that differs', 'hint not allowed', 'complexity covered', 'complexity asked twice',
  'go-ahead without a time claim', 'go-ahead out of place', 'go-ahead that asks the complexity',
  'walkthrough covered', 'edge cases covered', 'yes before a no', 'repeats a recent line',
  'repeats a recent question', 'encourage cooldown', 'mandatory facts missing', 'too long',
  'asks a new question where none is wanted', 'ends the interview too early',
] as const;
export type GuardReason = (typeof GUARD_REASONS)[number];

/**
 * Wave 12, decision P2: the classes of guard for a cloud verdict in hybrid (`rulesMaySpeak: false`).
 * DROPPED no longer guard there (the model decides whether it is spoken to, and style or order is
 * its call); SOFT refuse the words once with the reason, and on the final attempt the words are
 * used; HARD never let the words be spoken. Without hybrid every reason guards as before.
 */
export const DROPPED_GUARDS: readonly GuardReason[] = [
  'may not speak', 'go-ahead without a time claim', 'go-ahead out of place', 'go-ahead that asks the complexity',
  'complexity asked twice', 'encourage cooldown', 'says wrong', 'yes before a no', 'syntax error not named',
  'asks a new question where none is wanted',
];
export const SOFT_GUARDS: readonly GuardReason[] = [
  'turn cut off mid-sentence', 'tests already ran', 'quizzes a crash the edit removed', 'asks for the fix they stated',
  'complexity covered', 'walkthrough covered', 'edge cases covered', 'repeats a recent line', 'repeats a recent question',
  'too long',
  // P3: a hint the model wants is granted for the next attempt (supervise.ts); with no rung left it
  // is refused once (ask what they have tried) and used on the final attempt.
  'hint not allowed',
];
export const HARD_GUARDS: readonly GuardReason[] = [
  'role confusion', 'agrees with a value that differs', 'mandatory facts missing',
  // Lead, device check of wave 12: during a follow-up the model said goodbye ("We are all done,
  // great job today!") and asked for the candidate's questions; the follow-up and the wrap-up then
  // came anyway. Only the wrap-up may close or ask for their questions.
  'ends the interview too early',
];

/** Goodbye words, or the wrap-up's "any questions for me?", in a line. */
const CLOSING_WORDS = /\b(?:(?:great|nice|good) (?:job|work)(?: on [^.!?]{1,40})? today|thank(?:s| you)(?: so much)? for (?:your time|joining|coming|walking (?:me )?through)|(?:have a|enjoy (?:the|your)) (?:great|good|nice|wonderful) (?:rest of (?:your|the) )?(?:day|evening)|good ?bye|bye\b|(?:we(?:'re| are)|that'?s|you(?:'re| are)) (?:all )?(?:done|finished|set|wrapped up)(?: for today| here| with (?:the|this) (?:problem|interview))?\s*[.!]|that'?s all for today|questions for me|anything you(?:'d| would) like to ask me)/i;

/** The praise in a goodbye ("Great job", "Well done"), kept when nothing else is left. */
const PRAISE = /\b(?:great|nice|good) (?:job|work)\b|\bwell done\b|\bthat(?:'s| is) (?:right|correct)\b/i;

/**
 * Lead, second device check of wave 12: in a follow-up the model kept adding "Do you have any
 * questions for me?" (intent close) after a correct verdict, three turns in a row. Its verdict
 * sentences are good; only the closing sentence is out of place. Before the wrap-up those sentences
 * are dropped and the rest is kept (intent close becomes ack, or probe when a question is left);
 * in the wrap-up, a "close" that still asks something is the questions step, not the end.
 * Returns the verdict unchanged when nothing is to be done or nothing would be left.
 */
export function tidyClosing(s: State, v: BrainVerdict): BrainVerdict {
  const words = v.say;
  if (words === null) return v;
  if (s.phase === 'wrapUp') return v.intent === 'close' && words.includes('?') ? { ...v, intent: 'probe' } : v;
  if (s.phase === 'ended') return v;
  const sentences = words.split(/(?<=[.!?])\s+/).filter((x) => x.trim() !== '');
  const kept = sentences.filter((x) => !CLOSING_WORDS.test(x));
  if (kept.length === 0) {
    // Only a goodbye: the candidate is done with this step. Keep its praise (or a plain "Okay."),
    // and the supervisor's next step (one more follow-up, the wrap-up) follows it.
    const praise = PRAISE.exec(words)?.[0];
    const say = praise ? `${praise.charAt(0).toUpperCase()}${praise.slice(1).toLowerCase()}.` : 'Okay.';
    return { ...v, say, intent: 'ack' };
  }
  if (kept.length === sentences.length && v.intent !== 'close') return v;
  const say = kept.join(' ');
  const intent = v.intent === 'close' ? (say.includes('?') ? 'probe' : 'ack') : v.intent;
  return { ...v, say, intent };
}

/** A line that ends the interview or opens the wrap-up while the interview is not in the wrap-up. */
export function endsTooEarly(s: State, v: BrainVerdict, words: string): boolean {
  if (s.phase === 'wrapUp' || s.phase === 'ended') return false;
  return v.intent === 'close' || CLOSING_WORDS.test(words);
}

export interface GuardMode {
  /** A cloud verdict in hybrid: the classes of decision P2 apply. */
  hybrid?: boolean;
  /** The session will not ask again for this turn: soft guards keep the words. */
  final?: boolean;
}

export type GuardCtx = { facts: CodeFacts; text: string; encourageBefore: number | null; recent: string[]; unfinished?: boolean };

/** Why the brain's words cannot be used, or null when they can. Exported for the guard tests. */
export function guardReason(
  s: State, brief: TurnBrief, v: BrainVerdict, words: string, ctx: GuardCtx, mode: GuardMode = {},
): GuardReason | null {
  if (!mode.hybrid) return firstReason(s, brief, v, words, ctx, () => true);
  return firstReason(s, brief, v, words, ctx, (r) => !DROPPED_GUARDS.includes(r) && (!mode.final || !SOFT_GUARDS.includes(r)));
}

/** Whether a reason refuses the words only for this attempt (decision P2). */
export function isSoftGuard(reason: string | null | undefined): boolean {
  return reason != null && (SOFT_GUARDS as readonly string[]).includes(reason);
}

/** The first reason, in the order below, that `keep` keeps. */
function firstReason(
  s: State, brief: TurnBrief, v: BrainVerdict, words: string, ctx: GuardCtx, keep: (r: GuardReason) => boolean,
): GuardReason | null {
  for (const [reason, refuses] of checks(s, brief, v, words, ctx)) if (keep(reason) && refuses()) return reason;
  return null;
}

function checks(
  s: State, brief: TurnBrief, v: BrainVerdict, words: string, ctx: GuardCtx,
): [GuardReason, () => boolean][] {
  // `ctx.recent` is the one repeat set (`repeatSet`): the engine's own repeat rule looks at the same lines.
  const syntax = ctx.facts.syntax;
  const aboutCode = v.kind === 'codeQuestion' || v.intent === 'answerCode';
  // Wave 10c: layer 1 leaves or closes the follow-up here; a new question would keep it going.
  const closing = brief.fallback.move === 'ackFollowUp' || (brief.fallback.move === 'ack' && brief.fallback.say === leaveFollowUpLine());
  return [
    ['may not speak', () => !brief.maySpeak && !brief.addressed],
    // Cut off mid-sentence (ACC-M1): no reaction to half a thought and no next question. Layer 1's
    // reading decides, so a finished answer that only looks cut off is not refused (review M1).
    ['turn cut off mid-sentence', () => (ctx.unfinished ?? (!brief.addressed && dangling(ctx.text))) && !(GO_ON_SHORT as readonly string[]).includes(words)],
    // The tests are running, or already ran on this very code: sending them to run it is wrong (N10, review m6).
    ['tests already ran', () => RUN_IT_WORDS.test(words) && testsAlreadyRan(s, ctx.facts)],
    ['quizzes a crash the edit removed', () => quizzesStaleCrash(s, ctx.facts, words)],
    ['says wrong', () => /\bwrong\b/i.test(words)],
    // They just said what they will change (wave 7, item 4): asking it again ignores the answer.
    ['asks for the fix they stated', () => brief.pending?.ask === 'failingInput' && statesFix(ctx.text) && asksForChange(words)],
    ['role confusion', () => roleConfusion(words)],
    ['syntax error not named', () => {
      if (syntax?.ok !== false || !aboutCode) return false;
      const lower = words.toLowerCase();
      const needLine = syntax.line === null || lower.includes(`line ${syntax.line}`);
      // The message's first sentence, as the bank line says it.
      return !needLine || !lower.includes(syntaxHead(syntax.message ?? '').toLowerCase());
    }],
    ['agrees with a value that differs', () => {
      if (!brief.failing || !agrees(words)) return false;
      const value = valueOf(ctx.text, v.answerValue);
      return brief.failing.crashed || value === null || !sameValue(value, brief.failing.expected);
    }],
    ['hint not allowed', () => v.intent === 'hint' && brief.hint === null],
    ['asks a new question where none is wanted', () => closing && questionSentence(words) !== null],
    ['complexity covered', () => v.intent === 'askComplexity' && s.claims.time !== null && s.claims.space !== null],
    // Rephrasing the open complexity question asks it again too.
    ['complexity asked twice', () => complexityBlocked(s)
      && (v.intent === 'askComplexity' || (v.intent === 'rephraseLast' && isComplexityAsk(s.pending)) || asksAboutComplexity(words))],
    ['go-ahead without a time claim', () => praisesUnstatedComplexity(s, v, words)],
    // "Go ahead" is about coding: in the follow-up or the wrap-up there is nothing to go ahead with.
    ['go-ahead out of place', () => v.intent === 'goAhead' && s.phase !== 'discussing' && s.phase !== 'coding'],
    // A go-ahead that asks the complexity is mislabelled: as a go-ahead it would close the question it asks.
    ['go-ahead that asks the complexity', () => v.intent === 'goAhead' && asksAboutComplexity(words)],
    ['walkthrough covered', () => v.intent === 'askWalkthrough' && s.verifiedSinceEdit],
    ['edge cases covered', () => v.intent === 'askEdgeCases' && s.checklist.edgeCases !== undefined],
    ['yes before a no', () => v.kind === 'question' && yesBeforeNo(words)],
    ['repeats a recent line', () => ctx.recent.some((line) => sameLine(line, words))],
    ['repeats a recent question', () => ctx.recent.some((line) => sameQuestion(line, words))],
    ['encourage cooldown', () => v.intent === 'encourage' && ctx.encourageBefore !== null && s.now - ctx.encourageBefore < ENCOURAGE_COOLDOWN_SEC],
    ['mandatory facts missing', () => {
      if (!brief.mandatory || !brief.fallback.say) return false;
      const lower = words.toLowerCase();
      return anchors(brief.fallback.say).some((a) => !lower.includes(a.toLowerCase()));
    }],
    ['too long', () => sentenceCount(words) > MAX_SENTENCES || wordCount(words) > MAX_WORDS],
    ['ends the interview too early', () => endsTooEarly(s, v, words)],
  ];
}
