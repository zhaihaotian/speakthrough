// pickHint: the policy chose a hint rung; this task fits its wording to where the candidate says
// they are stuck. It may never say more than the rung does.

import type { TaskIO } from '@/contracts';
import { extractObject, text } from '../json';
import { clipEnd, packCode, packTurns, sections } from '../packer';
import { obj, str } from '../schema';
import { earlierTurns, lastSaid, safeReword } from './rewording';
import type { TaskSpec } from './types';

type In = TaskIO['pickHint']['in'];

// Level 5 states the key step outright; from there on the exact words are the hint.
const VERBATIM_FROM_LEVEL = 5;

const SYSTEM = `You are a coding interviewer giving one hint. The hint was already written. Reword it slightly so it follows naturally from where the candidate is stuck, and nothing more.

Rules:
- Say no more than the hint says: no extra step, no technique or data-structure name that is not in the hint, no code, no complexity.
- The same number of sentences or fewer. A question stays a question.
- Do not repeat or quote what the candidate said; a short lead-in that points at their sticking point is enough.
- If the hint already fits, return it unchanged.

Reply with JSON only: {"text": "..."}

Examples:
Candidate: "I do not know what to do when the sum gets too big" | Hint: "When the sum goes over the target, what could you give up to bring it back down?" -> {"text":"Let's look at exactly that moment: when the sum goes over the target, what could you give up to bring it back down?"}
Candidate: "maybe I should compare everything again" | Hint: "Do you need to look at every pair, or can something you already saw help you?" -> {"text":"Before you go down that road: do you need to look at every pair, or can something you already saw help you?"}`;

export const pickHint: TaskSpec<'pickHint'> = {
  name: 'pickHint',
  system: SYSTEM,
  schema: obj({ text: str() }),

  buildPrompt(input) {
    const earlier = packTurns(earlierTurns(input.recent), { maxTurns: 4, maxTokens: 240 });
    const code = packCode(input.code, 500);
    return sections(
      code && `Candidate's code so far:\n${code}`,
      earlier && `Earlier:\n${earlier}`,
      `Candidate: "${clipEnd(lastSaid(input.recent), 400)}" | Hint: ${JSON.stringify(clipEnd(input.rung, 700))} ->`,
    );
  },

  parse(raw, input) {
    const reworded = text(extractObject(raw).text, 'text');
    return { text: safeReword(reworded, input.rung, lastSaid(input.recent)) };
  },

  rule: (input) => ({ text: input.rung }),

  prefilter(input: In) {
    if (input.level >= VERBATIM_FROM_LEVEL || !input.rung.trim()) return { text: input.rung };
    // With nothing said and nothing typed there is nothing to fit the hint to.
    if (!input.recent.some((turn) => turn.who === 'you' && turn.text.trim()) && !input.code.trim()) return { text: input.rung };
    return null;
  },
};
