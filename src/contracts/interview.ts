// Interviewer contract (SPEC section 4): a checklist plus trigger rules, not a linear script.
// The policy is deterministic code. AI only classifies what the candidate said and rewords lines.

import type { Problem } from './problem';

export type CheckItem = 'clarify' | 'approach' | 'complexity' | 'edgeCases' | 'verify' | 'hiddenTests' | 'followUp';

export const CHECK_ITEMS: readonly CheckItem[] = [
  'clarify', 'approach', 'complexity', 'edgeCases', 'verify', 'hiddenTests', 'followUp',
];

/**
 * A check is recorded only when the item is really covered. In particular `hiddenTests` is set
 * only when every hidden test passes (too slow still counts as passing); failed attempts are not
 * a covered item.
 */
export const CHECK_LABELS: Record<CheckItem, string> = {
  clarify: 'Clarified the problem',
  approach: 'Approach agreed',
  complexity: 'Time & space complexity',
  edgeCases: 'Edge cases covered',
  verify: 'Traced or tested by hand',
  hiddenTests: 'Passes hidden tests',
  followUp: 'Follow-up discussed',
};

export interface CheckState {
  /** Seconds since the interview started when the item was (last) covered. */
  at: number;
  /** 'candidate' = did it unprompted; 'interviewer' = only after being asked. Unprompted scores higher. */
  by: 'candidate' | 'interviewer';
  /** Short human text for the checklist card and the report: 'O(n) time, O(k) space · you said it'. */
  detail: string;
}

export type Checklist = Partial<Record<CheckItem, CheckState>> & { hintsUsed: number; stuckSec: number };

export interface InterviewerStyle {
  /** google: 1 problem + follow-ups, 45 min. meta: 2 problems, 40 min (P1). practice: untimed. */
  format: 'google' | 'meta' | 'practice';
  strictness: 'strict' | 'collaborative';
  /** false = Google Doc style: no Run button, trace by hand only. */
  allowRun: boolean;
}

export interface InterviewerConfig {
  /** Interview length in seconds; null in practice mode. */
  totalSec: number | null;
  stuckAfterSec: number;
  /** Seconds-left checkpoints, descending: [900, 600]. */
  warnAtSecLeft: number[];
  maxHintLevel: number;
}

export const DEFAULT_STYLE: InterviewerStyle = { format: 'google', strictness: 'strict', allowRun: true };

export function totalSecFor(format: InterviewerStyle['format']): number | null {
  if (format === 'google') return 45 * 60;
  if (format === 'meta') return 40 * 60;
  return null;
}

/** What one finished utterance of the candidate is. Exactly one primary category, plus anything else it also does. */
export type UtteranceCategory =
  | 'question'     // asks the interviewer something about the problem or the rules
  | 'approach'     // proposes or describes how to solve it
  | 'complexity'   // states time and/or space complexity
  | 'edgeCase'     // raises a special input or tricky case
  | 'tracing'      // walks an example through the idea or the code
  | 'startCoding'  // announces they will start writing code now
  | 'thinking'     // thinks aloud or narrates code; not addressed to the interviewer
  | 'done'         // says the solution is finished
  | 'stuck'        // says they are stuck, or asks for a hint
  | 'repeat'       // asks the interviewer to repeat
  | 'slower'       // asks the interviewer to speak more slowly
  | 'timeAsk'      // asks how much time is left
  | 'howToSay'     // asks how to say something in English
  | 'answer'       // answers what the interviewer just asked (follow-up, check-in, self-assessment)
  | 'smallTalk'    // greeting, thanks, "okay"
  | 'unsure';      // might be a question for the interviewer; show the "Ask the interviewer?" chip

export const UTTERANCE_CATEGORIES: readonly UtteranceCategory[] = [
  'question', 'approach', 'complexity', 'edgeCase', 'tracing', 'startCoding', 'thinking', 'done',
  'stuck', 'repeat', 'slower', 'timeAsk', 'howToSay', 'answer', 'smallTalk', 'unsure',
];

export type ApproachQuality = 'optimal' | 'better' | 'brute' | 'wrong' | 'unclear';

export interface ApproachMatch {
  /** Problem.hidden.approaches[].id, or null when it matches none of them. */
  id: string | null;
  quality: ApproachQuality;
}

/** Everything the classifiers extracted from one finished utterance. Built by the session controller. */
export interface UtteranceInfo {
  text: string;
  category: UtteranceCategory;
  /** Other categories the same utterance also covers ("...that's O(n). I'm done." → complexity + done). */
  also: UtteranceCategory[];
  /** Set when 'approach' is the category or in `also`. */
  approach: ApproachMatch | null;
  /** Canonical big-O the candidate stated in this utterance, if any. */
  time: string | null;
  space: string | null;
  /** Problem.hidden.edgeCases[].id values this utterance raises or asks about. */
  edgeIds: string[];
}

/** What the interviewer is waiting for the candidate to answer. */
export type PendingAsk =
  | 'approach' | 'timeComplexity' | 'spaceComplexity' | 'complexity' | 'confirmComplexity'
  | 'walkthrough' | 'failingInput' | 'optimize' | 'otherCases' | 'followUp'
  | 'checkIn' | 'selfAssess' | 'questions';

export type InterviewerMove =
  | 'silent'              // say nothing (the default while the candidate thinks aloud or codes)
  | 'opening'             // greeting + length + problem + "ask questions, think out loud"
  | 'answer'              // answer a clarifying question (effect: answerQuestion)
  | 'restate'             // the candidate misread the problem: restate the requirement
  | 'askApproachFirst'    // strict: "Before you code, can you walk me through your approach?"
  | 'askComplexity'       // ask for whatever part of time/space is still missing
  | 'challengeComplexity' // the stated complexity contradicts the matched approach
  | 'pushOptimize'        // "Can you do better?", naming the wasted resource
  | 'askWalkthrough'      // "Can you walk me through it with an example?"
  | 'goAhead'             // "Sounds good. Go ahead and code it."
  | 'checkIn'             // "Want to talk me through where you're stuck?" (not a hint)
  | 'hint'                // next rung of the hint ladder
  | 'scopeCut'            // "Let's get something working first, maybe the simpler approach."
  | 'askFailingInput'     // strict: "What does your code return for "abba"?"
  | 'pointAtBug'          // collaborative: point at the failing case more directly
  | 'askOtherCases'       // collaborative: "Any other cases you'd test?"
  | 'followUp'            // a follow-up from the problem's list (effect: pickFollowUp)
  | 'ackFollowUp'         // "Good. That's enough, you don't have to code it."
  | 'secondProblem'       // P1
  | 'timeWarning'         // "We have about 10 minutes left."
  | 'timeAnswer'          // answers "how much time do we have?"
  | 'repeat'              // replay the last interviewer line (optionally slower)
  | 'ack'                 // a short neutral acknowledgement ("Okay." / "Sure.")
  | 'selfAssess'          // "That's all I had. How do you think it went?"
  | 'wrapUp';             // "Thanks. Your report is ready. Do you have any questions for me?"

export type InterviewPhase = 'opening' | 'discussing' | 'coding' | 'afterDone' | 'followUp' | 'wrapUp' | 'ended';

/** Result of the silent hidden-test run, as the policy needs it. Built from runner JudgeResult. */
export interface JudgeSummary {
  passed: number;
  total: number;
  allPassed: boolean;
  /** Correct, but the large input ran far slower than the reference solution (or timed out). */
  tooSlow: boolean;
  /** Syntax error or crash before any test ran; the message, else null. */
  error: string | null;
  /** The failing test with the shortest input, for "What does your code return for …?". */
  shortestFail: { input: string; expected: string; got: string; edgeId: string | null } | null;
}

/** Cloud review of code that already passes every hidden test. */
export interface CodeReview {
  time: string;
  space: string;
  /** True when time and space match an optimal approach of the problem. */
  optimal: boolean;
  approachId: string | null;
  /** Up to 3 short code-quality notes for the report. */
  quality: string[];
  /** One short sentence the interviewer can open with: "Nice, that's clean." */
  praise: string;
}

/** Events the session controller feeds to the policy. `at` is seconds since the interview started. */
export type PolicyEvent =
  | { kind: 'start'; at: number }
  /**
   * `heardAt` is when the candidate finished saying it (seconds since the start; never after `at`).
   * `at` is when the event is dispatched, which can be later: the controller handles utterances one
   * at a time. Use `heardAt` to decide what the candidate was replying to.
   */
  | { kind: 'utterance'; at: number; heardAt: number; info: UtteranceInfo }
  /** Ctrl+Enter or the "Ask the interviewer?" chip: respond to `text` as a question. */
  | { kind: 'ask'; at: number; text: string }
  | { kind: 'codeChanged'; at: number; lines: number; chars: number }
  | { kind: 'run'; at: number; ok: boolean }
  | { kind: 'doneButton'; at: number }
  /**
   * `version` is the code version that was judged (1, 2, …). `result` is null when the hidden tests
   * could not be run at all (the runner failed, not the candidate's code): the policy must not blame
   * the code, and a later "I'm done" may try again.
   */
  | { kind: 'judged'; at: number; version: number; result: JudgeSummary | null }
  /** `review` is null when the cloud review was skipped (offline) or failed. `version` says which code it is about. */
  | { kind: 'reviewed'; at: number; version: number; review: CodeReview | null }
  /** The controller resolved effect 'pickFollowUp' and spoke followUps[index]. */
  | { kind: 'followUpAsked'; at: number; index: number }
  | { kind: 'tick'; at: number }
  | { kind: 'endPressed'; at: number };

/**
 * Work the controller must do for a decision:
 * - judge: run the hidden tests silently, save a code version, then dispatch 'judged'.
 * - review: send code + problem to the cloud (only after all tests pass), then dispatch 'reviewed'.
 * - answerQuestion: call the answerClarification task for the triggering text and speak the answer.
 * - pickFollowUp: choose among decision.followUp.candidates, speak it, then dispatch 'followUpAsked'.
 * - finish: end the session and build the report.
 */
export type PolicyEffect = 'judge' | 'review' | 'answerQuestion' | 'pickFollowUp' | 'finish';

export interface Decision {
  move: InterviewerMove;
  /** Canonical English line to speak. null when silent, or when an effect produces the line. */
  say: string | null;
  /** Whether an on-device task may reword `say`: 'reply' → interviewerReply, 'hint' → pickHint. */
  rephrase: 'none' | 'reply' | 'hint';
  effects: PolicyEffect[];
  /** Checklist items newly covered or updated by this event. */
  checks: { item: CheckItem; state: CheckState }[];
  /** Label for the candidate's transcript line that caused this ('approach · optimal', 'thinking aloud'). */
  tag: string | null;
  /** System line for the transcript ("I'm done · hidden tests ran silently in your browser"). */
  note: string | null;
  /** Show the "Ask the interviewer?" chip under the candidate's line. */
  askChip: boolean;
  /** Set on move 'hint': the rung just used (1–5). */
  hintLevel: number | null;
  /** Set on move 'followUp': indexes into problem.hidden.followUps the controller may choose from. */
  followUp: { candidates: number[]; verbalOnly: boolean } | null;
  /** Set on move 'repeat': playback rate for replaying the last interviewer line. */
  replayRate: number | null;
}

export interface PolicyView {
  checklist: Checklist;
  phase: InterviewPhase;
  pending: PendingAsk | null;
  /** Highest hint rung used so far (0 = none). */
  hintLevel: number;
  /** Latest approach the candidate committed to. */
  approach: ApproachMatch | null;
  complexity: { time: string | null; space: string | null };
  edgeIdsCovered: string[];
  /** Indexes of follow-ups already asked. */
  followUpsAsked: number[];
  /** After the 10-minutes-left checkpoint, follow-ups are discussed, not coded. */
  verbalOnly: boolean;
  ended: boolean;
}

export interface PolicyInit {
  problem: Problem;
  style: InterviewerStyle;
  config: InterviewerConfig;
}

/**
 * Deterministic and synchronous: no timers, no I/O, no randomness, no Date. Time only enters
 * through event.at. The same event sequence always yields the same decisions.
 * src/session/policy.ts exports `createPolicy(init: PolicyInit): Policy`.
 */
export interface Policy {
  dispatch(event: PolicyEvent): Decision;
  view(): PolicyView;
}
