// interviewerReply: make the policy's canonical line fit what the candidate just said. The line's
// meaning is decided by deterministic code; this task changes wording only.

import type { InterviewerMove, TaskIO } from '@/contracts';
import { extractObject, text } from '../json';
import { clipEnd, packTurns, sections } from '../packer';
import { obj, str } from '../schema';
import { earlierTurns, lastSaid, safeReword } from './rewording';
import type { TaskSpec } from './types';

type In = TaskIO['interviewerReply']['in'];

// Lines that must be said word for word: they carry the problem, an exact question from the
// bank, a time, or a replay.
const VERBATIM_MOVES: readonly InterviewerMove[] = [
  'silent', 'opening', 'followUp', 'secondProblem', 'timeWarning', 'timeAnswer', 'repeat', 'hint', 'answer',
];

const SYSTEM = `You reword one line for a coding interviewer so it sounds natural right after what the candidate just said. The line was already chosen; keep exactly its meaning and intent.

Rules:
- The same number of sentences or fewer, and about the same length.
- Add nothing: no new information, no hints, no technique or data-structure names, no complexity.
- Keep every number and every quoted input exactly as written.
- A question stays a question; a statement stays a statement.
- Never say the candidate is wrong. Never ask them to write the brute force.
- Do not repeat or quote what the candidate said; a short lead-in such as "Okay," or "And" is enough.
- Style "strict": brief and neutral. Style "collaborative": warm and encouraging.
- If the line already fits, return it unchanged.

Reply with JSON only: {"text": "..."}

Examples:
[strict] Candidate: "then I just return the biggest value I found" | Line: "What's the time complexity?" -> {"text":"And what's the time complexity of that?"}
[collaborative] Candidate: "so I sort it first and then scan once" | Line: "Sounds good. Go ahead and code it." -> {"text":"That sounds good to me. Go ahead and code it up."}
[strict] Candidate: "I think that covers it" | Line: "Let's try one input. What does your code return for \\"aab\\"?" -> {"text":"Okay, let's try one input. What does your code return for \\"aab\\"?"}
[collaborative] Candidate: "sorry I went quiet for a bit" | Line: "Want to talk me through where you're stuck?" -> {"text":"No problem, want to talk me through where you're stuck?"}`;

export const interviewerReply: TaskSpec<'interviewerReply'> = {
  name: 'interviewerReply',
  system: SYSTEM,
  schema: obj({ text: str() }),

  buildPrompt(input) {
    const earlier = packTurns(earlierTurns(input.recent), { maxTurns: 3, maxTokens: 200 });
    return sections(
      earlier && `Earlier:\n${earlier}`,
      `[${input.strictness}] Candidate: "${clipEnd(lastSaid(input.recent), 400)}" | Line: ${JSON.stringify(clipEnd(input.canonical, 600))} ->`,
    );
  },

  parse(raw, input) {
    const reworded = text(extractObject(raw).text, 'text');
    return { text: safeReword(reworded, input.canonical, lastSaid(input.recent)) };
  },

  rule: (input) => ({ text: input.canonical }),

  prefilter(input: In) {
    if (VERBATIM_MOVES.includes(input.move)) return { text: input.canonical };
    // Nothing was said yet, so there is nothing to fit the line to.
    if (!input.recent.some((turn) => turn.who === 'you' && turn.text.trim())) return { text: input.canonical };
    if (!input.canonical.trim()) return { text: input.canonical };
    return null;
  },
};
