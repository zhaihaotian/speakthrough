// The final attempt of a turn (wave 12 replays): words a guard would refuse are reworded rather than
// leaving a turn that owes a reply in silence. One place for every such rewrite, in order.

import type { BrainVerdict, TurnBrief } from '@/contracts';
import { demandsReply, sameLine } from './cues';
import { asksIfRight } from './goals';
import { withoutLaterHint } from './laterHint';
import { withoutBruteCodeAsk, withoutOptimizeAsk } from './optimizeAsks';
import type { State } from './state';

/** A later rung becomes the allowed one; "code it" to a brute force becomes the optimise ask; a third optimise ask is dropped. */
export function finalWords(s: State, brief: TurnBrief, v: BrainVerdict, text: string, lastSaid: readonly string[]): BrainVerdict {
  return withoutOptimizeAsk(s, withoutBruteCodeAsk(s, brief, withoutLaterHint(s, brief, v)), text, lastSaid);
}

/**
 * Third replay: "Tell me whether I am right." after the model had just given its verdict: the model
 * gave it again, and the line said last is never said again, so nothing was said. On the final
 * attempt, a turn that demands that reply again (a verdict, any reply) hears it as a restatement;
 * other words that repeat the last line are still refused (null): they answer something else.
 */
export function sayAgainIfOwed(words: string, lastSaid: readonly string[], owed: boolean, text: string): string | null {
  if (!lastSaid.some((line) => sameLine(line, words))) return words;
  return owed && (demandsReply(text) || asksIfRight(text)) ? `As I said: ${words}` : null;
}
