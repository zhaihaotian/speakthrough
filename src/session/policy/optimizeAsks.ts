// Wave 12 replay fix: after the candidate stated the brute force the model asked whether it could be
// faster, then asked it again in new words on each of the next four turns while they went on with
// the brute force. The model's optimise asks now count as the policy's own pushes (`pushedFor`,
// `pushesBeforeCoding`, so layer 1's own cap PUSH_BEFORE_CODING_MAX stops the brief's push too; the
// fallback's push was taken back whenever the model worded it, as no intent maps to 'pushOptimize').
// A third ask on the same approach that the candidate did not take up is refused once (SOFT); on
// the final attempt the question is dropped and the rest of the words kept.

import type { BrainVerdict, TurnBrief } from '@/contracts';
import { pushOptimizeLine } from '../lines';
import { questionSentence, sameLine } from './cues';
import { approachKey, belowScopeCut, findApproach, setPending } from './state';
import type { State } from './state';

/** Asks whether it can be faster: "Can we do better?", "How can we optimize this?", "Can you avoid checking every pair?". */
const OPTIMIZE_ASK = new RegExp([
  String.raw`\bfaster\b`, String.raw`\bquicker\b`, String.raw`\b(?:do|be) (?:it |any |even |a bit |much )?better\b`,
  String.raw`\bbetter (?:than|approach|way|solution|time|complexity)\b`, String.raw`\boptimi[sz](?:e|ed|ing|ation)\b`,
  String.raw`\bimprove (?:on |upon )?(?:it|this|that|your|the (?:time|running time|runtime|complexity|time complexity|solution|approach|algorithm|speed|performance))\b`,
  String.raw`\bmore efficient\b`, String.raw`\bspeed (?:it|this|that) up\b`, String.raw`\bless (?:work|time)\b`,
  String.raw`\b(?:reduce|lower|cut) (?:the |that |your )?(?:time|running time|runtime|complexity|time complexity)\b`,
  String.raw`\bavoid (?:checking|looking at|trying|comparing|computing) (?:every|all|each)\b`,
  String.raw`\bo\s*\(\s*n\s*\)\s+instead\b`, String.raw`\bin (?:linear|one pass|a single pass|o\s*\(\s*n\s*\))`,
].join('|'), 'i');

/** The candidate takes the push up: they talk about doing it faster, or name a technique that might. */
const TAKES_UP = /\b(?:faster|quicker|optimi[sz]|improv|efficien|speed (?:it |this )?up|better (?:way|approach|solution|time)|do better|less work|linear|one pass|single pass|o of n\b(?! squared| square| log| times)|n log n|log n|o\s*\(\s*n\s*\)|reduc|avoid|skip|prune|instead of|not (?:check|look at|try|compute) every|sort|hash|pointers?\b|binary search|heap|stack|greedy|dynamic programming|sliding window|prefix)/i;

/** The question sentence of the words asks whether it can be faster. */
export function asksToOptimize(words: string): boolean {
  const asked = questionSentence(words);
  return asked !== null && OPTIMIZE_ASK.test(asked);
}

export function takesUpOptimize(text: string): boolean {
  return TAKES_UP.test(text.replace(/[‘’]/g, "'"));
}

function keyNow(s: State): string {
  return s.approach ? approachKey(s.approach) : '?';
}

/** How often the interviewer asked to optimise the approach the candidate holds now (since they last changed it). */
export function optimizeAsks(s: State): number {
  const key = keyNow(s);
  return s.pushedFor.filter((k) => k === key).length;
}

/** At most this many optimise asks per approach the candidate does not take up. */
export const OPTIMIZE_ASKS_MAX = 2;

/** The words push for a faster solution a third time while the candidate goes on with theirs (SOFT). */
export function optimizeAskedTwice(s: State, words: string, text: string): boolean {
  if (s.phase !== 'discussing' && s.phase !== 'coding') return false;
  return asksToOptimize(words) && optimizeAsks(s) >= OPTIMIZE_ASKS_MAX && !takesUpOptimize(text);
}

/**
 * After accepted words (not a mandatory line): an optimise ask counts as a push; once the pushes
 * reached the cap and the candidate goes on, the open "can you do better?" is let go.
 */
export function afterOptimizeWords(s: State, words: string, text: string, at: number): void {
  if (s.phase !== 'discussing' && s.phase !== 'coding') return;
  if (asksToOptimize(words)) {
    s.pushedFor.push(keyNow(s));
    s.pushesBeforeCoding += 1;
    return;
  }
  if (s.pending === 'optimize' && optimizeAsks(s) >= OPTIMIZE_ASKS_MAX && !takesUpOptimize(text)) setPending(s, null, at);
}

/**
 * The final attempt: the optimise question is dropped and the rest kept (as `tidyClosing` keeps the
 * verdict); nothing left is a short go-ahead when their time is on the table (the go-ahead rules),
 * else a plain acknowledgement, never the line said last.
 */
export function withoutOptimizeAsk(s: State, v: BrainVerdict, text: string, lastSaid: readonly string[]): BrainVerdict {
  const words = v.say;
  if (words === null || !optimizeAskedTwice(s, words, text)) return v;
  const sentences = words.split(/(?<=[.!?])\s+/).filter((x) => x.trim() !== '');
  const kept = sentences.filter((x) => !(x.trim().endsWith('?') && OPTIMIZE_ASK.test(x)));
  if (kept.length > 0) {
    const say = kept.join(' ');
    return { ...v, say, intent: say.includes('?') || v.intent === 'goAhead' ? v.intent : 'ack' };
  }
  const options: [string, BrainVerdict['intent']][] = s.claims.time !== null
    ? [['Sure, go ahead.', 'goAhead'], ['Okay.', 'ack'], ['Okay, go on.', 'ack']]
    : [['Okay.', 'ack'], ['Okay, go on.', 'ack']];
  const [say, intent] = options.find(([line]) => !lastSaid.some((old) => sameLine(old, line))) ?? options[0] as [string, BrainVerdict['intent']];
  return { ...v, say, intent };
}

// ---- Third replay: "That works. How would you implement that?" to a brute force (CLAUDE.md rule 10) ----

/** Asks them to write the code: "How would you implement that?", "Go ahead and code it." */
const CODE_ASK = /\b(?:how (?:would|will|do|can) you (?:implement|code|write|program)|implement (?:it|that|this|the)|code (?:it|that|this)(?: up)?|write (?:it|that|this|the code|some code)|go ahead and (?:code|write|implement|start)|(?:start|begin) (?:coding|writing|implementing)|let'?s (?:code|write|implement)|you can (?:code|write|implement|start coding))\b/i;

function bruteNow(s: State): boolean {
  return s.approach?.quality === 'brute' || findApproach(s, s.approach?.id)?.tier === 'brute';
}

/**
 * While discussing, their plan is the brute force and the words send them to code it (a go-ahead, or
 * "how would you implement that?"). Not once coding it is their choice: after two optimise asks,
 * when layer 1 itself gives the go-ahead (they insist, or the pushes before coding are used up), or
 * when the time is short (SOFT).
 */
export function asksToCodeBrute(s: State, brief: TurnBrief, v: BrainVerdict, words: string): boolean {
  if (s.phase !== 'discussing' || !bruteNow(s)) return false;
  if (v.intent !== 'goAhead' && !CODE_ASK.test(words)) return false;
  return optimizeAsks(s) < OPTIMIZE_ASKS_MAX && brief.fallback.move !== 'goAhead' && !belowScopeCut(s, s.now);
}

/** The final attempt: the optimise ask instead of sending them to code the brute force. */
export function withoutBruteCodeAsk(s: State, brief: TurnBrief, v: BrainVerdict): BrainVerdict {
  if (v.say === null || !asksToCodeBrute(s, brief, v, v.say)) return v;
  // Layer 1's own push on this turn is the line; else the plain question, or a second one in other words.
  const own = brief.fallback.move === 'pushOptimize' ? brief.fallback.say : null;
  const say = own ?? (optimizeAsks(s) === 0 ? pushOptimizeLine() : 'Before you code it: is there a way to do less work?');
  return { ...v, say, intent: 'probe' };
}
