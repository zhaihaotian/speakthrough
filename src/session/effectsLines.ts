// v0.3: the outbox lines an interviewer decision makes (pure; split out of effects.ts).

import type { Decision } from '@/contracts';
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
 * The decision's own line: the brain's words or the bank line, never reworded. No line is marked
 * for the device voice here: in private mode voice.ts keeps every line on the device, in hybrid and
 * cloud mode one voice reads the whole interview, quotes of the candidate's code included.
 */
export function decisionLine({ decision, event }: Step, text: string): OutLine {
  const words = decision.words ?? 'bank';
  const brain = event.kind === 'turn' && words === 'brain' ? event.brain : null;
  const source = brain ? (brain.engine === 'cloud' ? 'cloud' : 'on_device') : 'bank';
  return {
    ...plainLine(decision.move, text),
    words: brain ? 'brain' : 'bank',
    source,
    latencyMs: brain ? brain.latencyMs : null,
    hintLevel: decision.move === 'hint' ? decision.hintLevel : null,
    unprompted: decision.unprompted === true,
  };
}
