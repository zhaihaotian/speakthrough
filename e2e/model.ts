// The scripted cloud and device models of the end-to-end interview. The app asks them through the
// test hook (e2e/app/hook.ts); every request is kept, so the test can check what the interviewer
// model was told. The interviewer script reads only the turn text and the session facts the app
// computed, like the real model does.

import type { CodeReview, InterviewerAct, ReportAi, TaskIO, TaskName } from '@/contracts';
import type { E2EAnswer } from './app/hook';

type ActInput = TaskIO['interviewerAct']['in'];

export const TURNS = {
  /** Its two interviewerAct calls fail: the room shows the no-reply note and says nothing. */
  unanswered: 'Hello, can you hear me?',
  clarify: 'Can the string be empty?',
  approach: "I would use a sliding window with the last index of each character. That's O(n) time and O(k) space.",
  done: "I think I'm done.",
  followUp: 'I would keep only the last-seen map and the best length, and update them as each character arrives.',
  selfAssess: 'I think it went well. I explained my plan before coding.',
} as const;

export const REPLIES = {
  clarify: 'Yes, it can be empty. Then the answer is zero.',
  approach: 'Sounds good. Go ahead and code it.',
  done: 'Okay, let me run the hidden tests.',
  followUp: 'All the hidden tests pass. What if the string came in as a stream, too large to keep in memory?',
  afterFollowUp: 'That works. Good.',
  goodbye: 'Thanks for your time. That is all from me. Goodbye!',
} as const;

export const REPORT: ReportAi = {
  scores: [
    { dimension: 'clarify', score: 3, evidence: 'Asked whether the string can be empty.', atSec: null },
    { dimension: 'solve', score: 4, evidence: 'Chose the sliding window with last-seen indexes.', atSec: null },
    { dimension: 'code', score: 4, evidence: 'Every hidden test passed on the first submission.', atSec: null },
    { dimension: 'verify', score: 2, evidence: 'Ran the examples but traced no input by hand.', atSec: null },
    { dimension: 'communicate', score: 3, evidence: 'Explained the plan before coding.', atSec: null },
  ],
  summary: 'A clear session with a correct optimal solution.',
  sayItBetter: [],
  nativeWalkthrough: 'I keep a window with no repeated character and the last index of each character.',
  nextTime: 'Trace one tricky input by hand before saying you are done.',
};

const REVIEW: CodeReview = {
  time: 'O(n)', space: 'O(k)', optimal: true, approachId: 'window-last-seen', quality: [], praise: 'Clean and clear.',
};

export function act(patch: Partial<InterviewerAct> = {}): InterviewerAct {
  return {
    reply: '', addressed: true, action: 'none', hintLevel: null, followUpId: null, covered: [], approachId: null,
    approachQuality: 'unclear', time: null, space: null, ...patch,
  };
}

function interviewer(input: ActInput): InterviewerAct | null {
  if (input.turn === null) {
    if (!/hidden tests just finished/.test(input.note ?? '')) return act({ addressed: false });
    return /passed (\d+) of \1\b/.test(input.facts.join(' '))
      ? act({ reply: REPLIES.followUp, addressed: false, action: 'ask_follow_up', followUpId: 'f2' })
      : act({ reply: 'Some hidden tests fail. Can you look at your code again?', addressed: false });
  }
  switch (input.turn) {
    case TURNS.unanswered:
      return null;
    case TURNS.clarify:
      return act({ reply: REPLIES.clarify, covered: ['clarify'] });
    case TURNS.approach:
      return act({
        reply: REPLIES.approach, covered: ['approach', 'complexity'], approachId: 'window-last-seen', approachQuality: 'optimal',
        time: 'O(n)', space: 'O(k)',
      });
    case TURNS.done:
      return act({ reply: REPLIES.done, action: 'run_hidden_tests' });
    case TURNS.followUp:
      return act({ reply: REPLIES.afterFollowUp, addressed: false, covered: ['followUp'] });
    case TURNS.selfAssess:
      return act({ reply: REPLIES.goodbye, action: 'end' });
    default:
      return act({ addressed: false });
  }
}

export interface ScriptedModel {
  answer(task: TaskName, input: unknown): E2EAnswer;
  /** Every request, in order. */
  readonly calls: { task: TaskName; input: unknown }[];
  /** The interviewerAct requests, in order. */
  told(): ActInput[];
}

export function scriptedModel(): ScriptedModel {
  const calls: { task: TaskName; input: unknown }[] = [];
  const ok = (value: unknown): E2EAnswer => ({ ok: true, value });
  const fail = (error: string): E2EAnswer => ({ ok: false, error });
  return {
    calls,
    told: () => calls.filter((c) => c.task === 'interviewerAct').map((c) => c.input as ActInput),
    answer(task, input) {
      calls.push({ task, input });
      switch (task) {
        case 'interviewerAct': {
          const decided = interviewer(input as ActInput);
          return decided ? ok(decided) : fail('503 high demand (scripted)');
        }
        case 'finalReport':
          return ok(REPORT);
        case 'coachTurns':
          return ok({ items: [] });
        case 'reviewCode':
          return ok(REVIEW);
        case 'refineTurn':
          return ok({ text: (input as TaskIO['refineTurn']['in']).text });
        case 'polishEnglish':
          return ok({ said: null, better: null, why: null });
        default:
          // Nobody speaks into the fake microphone, so nothing is heard, translated or generated.
          return fail(`${task} is not scripted`);
      }
    },
  };
}
