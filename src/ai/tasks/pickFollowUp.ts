// pickFollowUp: choose one follow-up from the problem's list. The questions were written in
// advance (by the cloud model or the bank); this task only picks, it never writes one.

import type { FollowUpKind, TaskIO } from '@/contracts';
import { BadOutputError, extractObject, finiteNumber } from '../json';
import { clipEnd, sections } from '../packer';
import { int, obj } from '../schema';
import type { TaskSpec } from './types';

type In = TaskIO['pickFollowUp']['in'];
type Out = TaskIO['pickFollowUp']['out'];

/** Below this, a follow-up is only talked through, so prefer ones that need no code. */
const SHORT_ON_TIME_SEC = 10 * 60;

// With time: extend the solution. Short on time: questions that can be answered in a sentence.
const WITH_TIME: readonly FollowUpKind[] = ['optimize', 'variant', 'constraint', 'scale', 'testing', 'edge', 'complexity'];
const SHORT_ON_TIME: readonly FollowUpKind[] = ['complexity', 'testing', 'edge', 'constraint', 'scale', 'variant', 'optimize'];

const SYSTEM = `You help a coding interviewer choose the next follow-up question from a prepared list.

Choose the one that fits best:
- With plenty of time left, prefer a question that extends the solution (a variant, a new constraint, optimizing, scaling up).
- With under 10 minutes left, prefer one that can be answered out loud in a sentence or two (complexity, testing, edge cases).
- Do not pick a question the session summary says was already covered.

Reply with JSON only: {"index": 0} using the number in front of the question.

Examples:
Time left: 25 minutes. Summary: optimal solution, complexity already discussed.
0 [complexity] What's the time complexity?
1 [variant] What if the input were a stream?
-> {"index":1}
Time left: 4 minutes. Summary: optimal solution, did not test by hand.
0 [variant] How would you return all such pairs?
1 [testing] Which test cases would you write?
-> {"index":1}`;

function rule(input: In): Out {
  const order = input.secLeft !== null && input.secLeft < SHORT_ON_TIME_SEC ? SHORT_ON_TIME : WITH_TIME;
  let best: { index: number; rank: number } | null = null;
  for (const followUp of input.followUps) {
    const at = order.indexOf(followUp.kind as FollowUpKind);
    const rank = at < 0 ? order.length : at;
    if (best === null || rank < best.rank) best = { index: followUp.index, rank };
  }
  // No candidates: there is nothing to pick. -1 never matches a follow-up.
  return { index: best ? best.index : -1 };
}

export const pickFollowUp: TaskSpec<'pickFollowUp'> = {
  name: 'pickFollowUp',
  system: SYSTEM,
  schema: obj({ index: int() }),

  buildPrompt(input) {
    const time = input.secLeft === null ? 'no limit' : `${Math.max(0, Math.round(input.secLeft / 60))} minutes`;
    const options = input.followUps.slice(0, 10).map((f) => `${f.index} [${f.kind}] ${clipEnd(f.ask, 240)}`).join('\n');
    return sections(`Time left: ${time}. Summary: ${clipEnd(input.summary.trim() || 'none', 400)}`, `${options}\n->`);
  },

  parse(raw, input) {
    const index = Math.round(finiteNumber(extractObject(raw).index, 'index'));
    if (!input.followUps.some((f) => f.index === index)) throw new BadOutputError(`index ${index} is not one of the follow-ups`);
    return { index };
  },

  rule,

  // Zero or one candidate leaves nothing to choose.
  prefilter: (input) => (input.followUps.length <= 1 ? rule(input) : null),
};
