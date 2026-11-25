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
  'asks a new question where none is wanted',
] as const;
export type GuardReason = (typeof GUARD_REASONS)[number];

/** Why the brain's words cannot be used, or null when they can. Exported for the guard tests. */
export function guardReason(
  s: State, brief: TurnBrief, v: BrainVerdict, words: string,
  ctx: { facts: CodeFacts; text: string; encourageBefore: number | null; recent: string[]; unfinished?: boolean },
): GuardReason | null {
  // `ctx.recent` is the one repeat set (`repeatSet`): the engine's own repeat rule looks at the same lines.
  if (!brief.maySpeak && !brief.addressed) return 'may not speak';
  // Cut off mid-sentence (ACC-M1): no reaction to half a thought and no next question. Layer 1's
  // reading decides, so a finished answer that only looks cut off is not refused (review M1).
  const unfinished = ctx.unfinished ?? (!brief.addressed && dangling(ctx.text));
  if (unfinished && !(GO_ON_SHORT as readonly string[]).includes(words)) return 'turn cut off mid-sentence';
  // The tests are running, or already ran on this very code: sending them to run it is wrong (N10, review m6).
  if (RUN_IT_WORDS.test(words) && testsAlreadyRan(s, ctx.facts)) return 'tests already ran';
  if (quizzesStaleCrash(s, ctx.facts, words)) return 'quizzes a crash the edit removed';
  if (/\bwrong\b/i.test(words)) return 'says wrong';
  // They just said what they will change (wave 7, item 4): asking it again ignores the answer.
  if (brief.pending?.ask === 'failingInput' && statesFix(ctx.text) && asksForChange(words)) return 'asks for the fix they stated';
  if (roleConfusion(words)) return 'role confusion';
  const syntax = ctx.facts.syntax;
  const aboutCode = v.kind === 'codeQuestion' || v.intent === 'answerCode';
  if (syntax?.ok === false && aboutCode) {
    const lower = words.toLowerCase();
    const needLine = syntax.line === null || lower.includes(`line ${syntax.line}`);
    // The message's first sentence, as the bank line says it.
    if (!needLine || !lower.includes(syntaxHead(syntax.message ?? '').toLowerCase())) return 'syntax error not named';
  }
  if (brief.failing && agrees(words)) {
    const value = valueOf(ctx.text, v.answerValue);
    if (brief.failing.crashed || value === null || !sameValue(value, brief.failing.expected)) return 'agrees with a value that differs';
  }
  if (v.intent === 'hint' && brief.hint === null) return 'hint not allowed';
  // Wave 10c: layer 1 leaves or closes the follow-up here; a new question would keep it going.
  const closing = brief.fallback.move === 'ackFollowUp' || (brief.fallback.move === 'ack' && brief.fallback.say === leaveFollowUpLine());
  if (closing && questionSentence(words) !== null) return 'asks a new question where none is wanted';
  if (v.intent === 'askComplexity' && s.claims.time !== null && s.claims.space !== null) return 'complexity covered';
  // Rephrasing the open complexity question asks it again too.
  const rephrases = v.intent === 'rephraseLast' && isComplexityAsk(s.pending);
  if (complexityBlocked(s) && (v.intent === 'askComplexity' || rephrases || asksAboutComplexity(words))) return 'complexity asked twice';
  if (praisesUnstatedComplexity(s, v, words)) return 'go-ahead without a time claim';
  // "Go ahead" is about coding: in the follow-up or the wrap-up there is nothing to go ahead with.
  if (v.intent === 'goAhead' && s.phase !== 'discussing' && s.phase !== 'coding') return 'go-ahead out of place';
  // A go-ahead that asks the complexity is mislabelled: as a go-ahead it would close the question it asks.
  if (v.intent === 'goAhead' && asksAboutComplexity(words)) return 'go-ahead that asks the complexity';
  if (v.intent === 'askWalkthrough' && s.verifiedSinceEdit) return 'walkthrough covered';
  if (v.intent === 'askEdgeCases' && s.checklist.edgeCases !== undefined) return 'edge cases covered';
  if (v.kind === 'question' && yesBeforeNo(words)) return 'yes before a no';
  if (ctx.recent.some((line) => sameLine(line, words))) return 'repeats a recent line';
  if (ctx.recent.some((line) => sameQuestion(line, words))) return 'repeats a recent question';
  if (v.intent === 'encourage' && ctx.encourageBefore !== null && s.now - ctx.encourageBefore < ENCOURAGE_COOLDOWN_SEC) {
    return 'encourage cooldown';
  }
  if (brief.mandatory && brief.fallback.say) {
    const lower = words.toLowerCase();
    if (anchors(brief.fallback.say).some((a) => !lower.includes(a.toLowerCase()))) return 'mandatory facts missing';
  }
  if (sentenceCount(words) > MAX_SENTENCES || wordCount(words) > MAX_WORDS) return 'too long';
  return null;
}
