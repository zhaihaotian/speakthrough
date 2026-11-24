// v0.3: the outbox lines an interviewer decision makes (pure; split out of effects.ts).

import type { Decision } from '@/contracts';
import { quotesProgramError } from './effectsText';
import type { OutLine } from './outbox';
import type { Step } from './types';

/** A bank line with nothing special about it (the opening cannot be cut off). */
export function plainLine(move: Decision['move'], text: string): OutLine {
  return {
    move, text, words: 'bank', source: 'bank', latencyMs: null, hintLevel: null, unprompted: false, localOnly: false,
    protect: move === 'opening',
  };
}

/**
 * The decision's own line: the brain's words or the bank line, never reworded. `quotesThem`: the
 * line quotes the candidate, so only the device voice may read it.
 */
export function decisionLine({ decision, event }: Step, text: string, quotesThem: (text: string) => boolean): OutLine {
  const words = decision.words ?? 'bank';
  const brain = event.kind === 'turn' && words === 'brain' ? event.brain : null;
  const source = brain ? (brain.engine === 'cloud' ? 'cloud' : 'on_device') : 'bank';
  const localOnly = quotesProgramError(event, text) || (brain !== null && quotesThem(text));
  return {
    ...plainLine(decision.move, text),
    words: brain ? 'brain' : 'bank',
    source,
    latencyMs: brain ? brain.latencyMs : null,
    hintLevel: decision.move === 'hint' ? decision.hintLevel : null,
    unprompted: decision.unprompted === true,
    localOnly,
  };
}
