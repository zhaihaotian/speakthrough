// Interviewer contract (SPEC section 4): a checklist plus trigger rules, not a linear script.
// The policy is deterministic code. Iteration 2 (v0.3) adds three layers (docs/briefs/iter2/README.md):
//   layer 1: deterministic rules and lines (this policy) — always present, the fallback of everything;
//   layer 2: ears (draft recogniser + on-device `hearTurn`) — the text the policy reads;
//   layer 3: the brain (`interviewerTurn`) — writes the words; this policy SUPERVISES it:
//            it writes the brief before the call and accepts, trims or replaces the words after it.

import type { InterviewerAct } from './ai';
import type { Problem } from './problem';
import type { SyntaxCheck } from './runner';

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
  edgeCases: 'Edge cases named',
  verify: 'Traced or tested by hand',
  hiddenTests: 'Passes hidden tests',
  followUp: 'Follow-up discussed',
};

/**
 * Wave 12 (the owner did not know what "Edge cases covered" meant): one plain sentence per item,
 * shown under its label in the report and as the hover text of the room's checklist card.
 */
export const CHECK_HELP: Record<CheckItem, string> = {
  clarify: 'You asked about the input or the rules before solving.',
  approach: 'You explained how you would solve it, and the interviewer agreed.',
  complexity: 'You stated the time and the space cost (big-O).',
  edgeCases: 'You named unusual inputs that could break the code, such as an empty list or a single item.',
  verify: 'You walked through the code with an example, or ran it, before saying you were done.',
  hiddenTests: 'Your code passed every hidden test.',
  followUp: 'You talked a follow-up question through with the interviewer.',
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
  | 'unsure'       // might be a question for the interviewer; show the "Ask the interviewer?" chip
  // v0.3, layer 1 (deterministic cues decide these; the brain may return them too):
  | 'codeQuestion' // about their own code: "line 11", "is this syntax right", "why does it crash", "my code"
  | 'checkIdea'    // asks for a reaction to what they just said: "is that okay", "does that make sense"
  | 'clarifyLast'  // does not understand the interviewer's previous line: "what do you mean", "sorry, what?"
  | 'willRun';     // will run or test before handing in: "let me run it first" (vetoes 'done')

export const UTTERANCE_CATEGORIES: readonly UtteranceCategory[] = [
  'question', 'approach', 'complexity', 'edgeCase', 'tracing', 'startCoding', 'thinking', 'done',
  'stuck', 'repeat', 'slower', 'timeAsk', 'howToSay', 'answer', 'smallTalk', 'unsure',
  'codeQuestion', 'checkIdea', 'clarifyLast', 'willRun',
];

/**
 * The four categories added in v0.3 for layer 1. The `classifyUtterance` MODEL schema does not offer
 * them (that model call left the live path); its prefilter/rule and the brain may return them.
 */
export const LAYER1_CATEGORIES: readonly UtteranceCategory[] = ['codeQuestion', 'checkIdea', 'clarifyLast', 'willRun'];

/**
 * Filler words. A turn made only of these ("um", "uh ah", "hmm") never reaches the interviewer:
 * it opens no reply, answers no pending question and earns no checklist note.
 */
export const FILLER_WORDS: readonly string[] = ['um', 'umm', 'uh', 'uhh', 'ah', 'er', 'erm', 'hmm', 'mm', 'mhm'];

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
  | 'wrapUp'              // "Thanks. Your report is ready. Do you have any questions for me?"
  // v0.3. Each may carry brain words (Decision.words 'brain') or a layer-1 line ('bank'):
  | 'react'               // reacts to what they said (an answer to the interviewer's own question, an idea,
                          // "is that okay"), then usually the next goal: "That makes sense. What's the complexity?"
  | 'answerCode'          // about their code, from the facts: "Line 11 is `if dp[amount] == 999999 :`. Python parses it."
  | 'probe'               // a guiding question about a crash or a claim that does not match the facts; never "wrong"
  | 'encourage'           // one short line after frustration; at most one per 180 s
  | 'rephraseLast';       // says its previous line again in plainer words ("what do you mean")

export type InterviewPhase = 'opening' | 'discussing' | 'coding' | 'afterDone' | 'followUp' | 'wrapUp' | 'ended';

/**
 * How the candidate's code crashed on one test, parsed by src/session/versions.ts from the harness
 * error text. The harness writes `"<Type>: <message>"` on the first line, then up to three frames of
 * the candidate's file as `"  line <N>, in <function>"`, innermost last. `"Timed out after N s"`
 * becomes type 'Timeout'. Example (evidence v1): IndexError / 'list index out of range' / 10 /
 * 'dp[i] = min(dp[i] , dp[i - value] + 1)'.
 */
export interface CrashInfo {
  /** Exception class name ('IndexError', 'RecursionError'), or 'Timeout'. */
  type: string;
  /** Python's message ('list index out of range'); '' when there is none. */
  message: string;
  /** 1-based line of the innermost frame in the candidate's code; null when no frame is in their file. */
  line: number | null;
  /** That line of the JUDGED code (not the editor now), trimmed, at most 120 characters; null when line is null. */
  lineText: string | null;
}

/** Result of the silent hidden-test run, as the policy needs it. Built from runner JudgeResult. */
export interface JudgeSummary {
  passed: number;
  total: number;
  allPassed: boolean;
  /** Correct, but the large input ran far slower than the reference solution (or timed out). */
  tooSlow: boolean;
  /** Syntax error or crash before any test ran (the code did not load); the message, else null. */
  error: string | null;
  /**
   * The failing test with the shortest input. `got` is the repr of the returned value, or (old
   * wording, kept for compatibility) 'an error' / 'nothing (it keeps running)' / 'no result' when
   * it returned nothing. Read `crash` for the real failure: a crash is never phrased as
   * "what does your code return".
   */
  shortestFail: {
    input: string;
    expected: string;
    got: string;
    edgeId: string | null;
    /** v0.3: set when this test raised or timed out; null when it returned a wrong value. Absent = unknown (old fixtures). */
    crash?: CrashInfo | null;
  } | null;
  /** v0.3: number of failing tests that raised or timed out (0..total). Absent = unknown. */
  crashed?: number;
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
  | { kind: 'endPressed'; at: number }
  // ---- v0.3 -------------------------------------------------------------------------------
  /**
   * One closed candidate turn (replaces 'utterance' in the v0.3 session path; 'utterance' stays for
   * the iteration-1 path and the old tests). `heardAt` = the turn's last voiced moment (seconds).
   * `facts` are the code facts the controller computed for this turn. `brain` is the brain's output
   * for this turn, or null when it was not called, failed, timed out or was discarded: the policy
   * then answers from layer 1 alone, and the result must still obey every rule (reply-always etc.).
   * The policy recomputes the brief at dispatch time; if its state changed since `brief()` (a tick,
   * an edit), the fresh brief rules.
   */
  | {
      kind: 'turn'; at: number; heardAt: number; turn: CandidateTurn; facts: CodeFacts; brain: BrainTurn | null;
      /**
       * Wave 10 (the owner's decision after the spoken retest): false = layer 1 must not word a reply
       * to this turn. The controller sends false in hybrid mode while a model engine can still be
       * asked. The policy then never puts a bank line into `say` as its reaction to what the
       * candidate said; when it has a reply to make and no usable model words, it returns a decision
       * with `unanswered: true` and leaves its state as it was before the event. Lines that are not
       * a reaction stay allowed: a replay ("say that again"), a line whose facts come from the judge
       * (`brief.mandatory`), and what an effect needs. Absent = true (no model engine can be asked:
       * the rule-only client, every engine gone for good; and old fixtures).
       */
      rulesMaySpeak?: boolean;
      /**
       * Wave 12 (the owner's second spoken retest: correct model replies were refused by the guards
       * and the interviewer stayed silent). True = the controller will not ask the model again for
       * this turn. The policy then USES the model's words even when a soft guard objects (style,
       * order of the checklist, length, "may not speak", a repeated question); only a hard guard
       * still refuses them (speaking as the candidate, agreeing against the facts, a mandatory
       * line's facts missing). Absent or false = this attempt may still be refused and asked again.
       */
      finalAttempt?: boolean;
    }
  /**
   * The line of a decision finished playing (`at` = end of playback), was cut off by the candidate
   * ('interrupted'), or was never played ('dropped'). Any decision can be dropped: an unprompted line
   * whose quiet never came (a turn opened first, or routing.floor.unpromptedGiveUpMs passed), or a
   * turn's reply that was still waiting when the candidate's NEXT turn closed (session ordering
   * rules, docs/briefs/iter2/session.md). A question the line asked counts as asked from THIS `at`:
   * words the candidate finished before it never answer it. A dropped line was never said: its
   * question was never asked, and a dropped reply to a mustReply turn is still owed (the next turn's
   * brief has mustReply true). `line` is the text actually spoken (the brain's words or the bank line).
   *
   * Since waves 7 and 8 of iteration 2, 'dropped' also covers a line the candidate talked into: a
   * reply to an explanation or a "Go on." whose first 1.5 s met the candidate's voice (with
   * headphones it was stopped there; without them it played on a paused microphone and the voice
   * was found when the microphone reopened). Part of such a line, or all of it, may have sounded;
   * it still counts as not said, and the candidate's next part is read with the turn before it.
   * A line stopped by a sound with no recognised word after it is said again from its start, once;
   * the policy gets ONE 'spoken' event for that line, with the outcome of the second playing.
   */
  | { kind: 'spoken'; at: number; move: InterviewerMove; line: string; outcome: 'played' | 'interrupted' | 'dropped' }
  /**
   * The candidate holds the floor (`open: true`: a turn opened: first voiced audio or first draft
   * word) or released it (`open: false`: no turn is open AND no closed turn is still in the pipeline
   * (hearing, brain, dispatch): the controller sends it after the last turn's 'turn' (or after a
   * filler-only turn is discarded), never at the close itself). While the floor is open the policy
   * makes no unprompted move (askApproachFirst, check-in, stuck hint, time lines wait); they are
   * re-evaluated on later ticks. A 'turn' event is never blocked by the floor: its reply is not
   * unprompted. Repeated events with the same `open` are harmless.
   */
  | { kind: 'floor'; at: number; open: boolean }
  /**
   * Lead mode: the answer to a Decision.act request (effect 'act'). `askedAt` is the `at` of the
   * event that asked; `act` is null when the model did not answer (after one retry).
   */
  | { kind: 'acted'; at: number; askedAt: number; reason: LeadActReason; act: InterviewerAct | null; latencyMs: number | null };

/** Lead mode: why the interviewer model is asked outside a candidate turn. */
export type LeadActReason = 'judged' | 'silence';

/**
 * Work the controller must do for a decision:
 * - judge: run the hidden tests silently, save a code version, then dispatch 'judged'.
 * - review: send code + problem to the cloud (only after all tests pass), then dispatch 'reviewed'.
 * - answerQuestion: call the answerClarification task for the triggering text and speak the answer.
 * - pickFollowUp: choose among decision.followUp.candidates, speak it, then dispatch 'followUpAsked'.
 * - finish: end the session and build the report.
 */
export type PolicyEffect = 'judge' | 'review' | 'answerQuestion' | 'pickFollowUp' | 'finish'
  /** Lead mode: ask the interviewer model about `Decision.act`, then dispatch 'acted'. */
  | 'act';

export interface Decision {
  move: InterviewerMove;
  // v0.3 fields are optional only so iteration-1 fixtures compile; the v0.3 policy always sets them.
  /** Where `say` came from: 'brain' = the brain's words, accepted by the supervisor; 'bank' = a layer-1 line. Absent = 'bank'. */
  words?: 'bank' | 'brain';
  /** The brain's intent behind an accepted reply (for counting and the debug panel); null for bank lines. */
  intent?: BrainIntent | null;
  /**
   * True for a line nobody asked for right now (askApproachFirst, check-in, stuck hint, time
   * warning, scope cut). The controller speaks it only when no turn is open and the candidate has
   * been quiet for `routing.floor.unpromptedQuietMs`; if a turn opens first, or
   * `routing.floor.unpromptedGiveUpMs` passes, it drops the line and dispatches 'spoken' with
   * outcome 'dropped'. Absent = false.
   */
  unprompted?: boolean;
  /** Canonical English line to speak. null when silent, or when an effect produces the line. */
  say: string | null;
  /**
   * Wave 10: a reply was due, layer 1 was not allowed to word it (`rulesMaySpeak: false`) and no
   * usable model words came. Nothing is said (`say` is null, no effects) and the policy's state is
   * as before the event, so the same turn can be dispatched again with a later model answer, alone
   * or joined with the candidate's next part. Absent = false.
   */
  unanswered?: boolean;
  /**
   * Wave 10b, with `unanswered`: why no model words were used, in plain words a model can act on
   * ("no answer came", "said nothing although a reply is owed", or the guard's reason such as
   * "gives a hint that is not allowed"). The controller passes it, with the refused words, to the
   * model on the next attempt (`interviewerTurn` input `retry`). Null or absent = no reason known.
   */
  unansweredWhy?: string | null;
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
  /** Lead mode, with effect 'act': what the model is told instead of a candidate turn. */
  act?: { reason: LeadActReason; note: string } | null;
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
  // v0.3 (optional only so old fixtures compile; the v0.3 policy always sets them):
  /**
   * The last judged result, KEPT after the interviewer asked about it (iteration 1 dropped it), until
   * a newer version is judged. The brief's facts and the crash-aware ladder read it.
   */
  lastJudge?: { version: number; at: number; summary: JudgeSummary } | null;
  /** The candidate holds the floor (last 'floor' event). */
  floorOpen?: boolean;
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
 *
 * v0.3 turn flow (the session controller drives it; see docs/briefs/iter2/README.md):
 *   1. the turn assembler closes a candidate turn; hearing has replaced the draft (or the draft stands);
 *   2. the controller classifies the text with the layer-1 rules (ai.run(..., { ruleOnly: true }))
 *      and computes CodeFacts (referenced lines, runner.check);
 *   3. `brief = policy.brief({ at, heardAt, turn, facts })`            (pure: changes nothing)
 *   4. if `brief.callBrain` and an engine is available: ai.run('interviewerTurn', { …, brief }) → BrainTurn,
 *      else brain = null;
 *   5. `decision = policy.dispatch({ kind: 'turn', at, heardAt, turn, facts, brain })`;
 *   6. the controller speaks decision.say (brain words or bank line) and, at the end of playback,
 *      dispatches { kind: 'spoken', … }.
 */
export interface Policy {
  dispatch(event: PolicyEvent): Decision;
  view(): PolicyView;
  /**
   * v0.3: what the brain is told about this turn. Pure: same state + same request → same brief, and
   * no state changes. Callable while the turn is still open (the brief then describes the turn so far).
   */
  brief(request: BriefRequest): TurnBrief;
}

// ---- v0.3: turns, the brief and the brain ------------------------------------------------------

/** Where the brain ran. 'cloud' = gemini-3.5-flash-lite through Firebase AI Logic; 'device' = Gemini Nano, direct Prompt API. */
export type BrainEngine = 'cloud' | 'device';

/**
 * How the interview runs. One mode since 2026-11-25 (the owner removed Private mode, wave 11):
 * 'hybrid' = Gemini Nano on the device hears each turn; the brain runs in the cloud, and the text of
 * each turn, the code and test facts leave the device for `interviewerTurn` only. Never audio.
 * It is no longer a setting: the app always starts a session with 'hybrid'. The type stays as the
 * marker of the v0.3 turn path (SessionDeps.interviewMode absent or null = the iteration-1 path).
 */
export type InterviewMode = 'hybrid';

/** Language of a heard turn. 'zh' / 'mixed': the candidate spoke Mandarin and the text is its English meaning. */
export type TurnLang = 'en' | 'zh' | 'mixed';

/** One closed candidate turn, as the controller hands it to the policy. */
export interface CandidateTurn {
  /** Id of the turn's transcript line. */
  id: string;
  /**
   * What the policy reads: the heard text (hearTurn), else the draft. For lang 'zh' / 'mixed' the
   * English meaning. Typed turns: what was typed.
   */
  text: string;
  /** The draft recogniser's words, segments joined with spaces; equals `text` for typed turns. */
  draft: string;
  typed: boolean;
  lang: TurnLang;
  /**
   * How the turn closed: silence (the floor rules), 'ask' (Ask button / Ctrl+Enter / the chip: treat
   * as addressed, like the old 'ask' event), 'typed' (the message box), 'cap' (45 s hard cap).
   */
  closedBy: 'silence' | 'ask' | 'typed' | 'cap';
  /** Seconds since the start: the turn's first voiced moment (typed: when sent). */
  startedAt: number;
  /** Layer-1 classification of `text` (cue prefilters + rule classifier, no model). Used whenever brain is null. */
  info: UtteranceInfo;
}

/** Facts about the candidate's code for one turn. Computed by the controller (it owns the editor and the runner). */
export interface CodeFacts {
  /**
   * Editor lines the turn names ("line 11", "line eleven", "11th line"), as they are in the editor
   * NOW, at most 3, in the order named. Lines that do not exist are in `missingLines` instead.
   */
  lines: { line: number; text: string }[];
  /** Line numbers the turn names that the editor does not have. */
  missingLines: number[];
  /** runner.check() of the editor text now; null when the runner was not ready or took over 300 ms. */
  syntax: SyntaxCheck | null;
  /** Number of lines in the editor now. */
  codeLines: number;
  /** The editor differs from the last judged version (true when nothing was judged yet). */
  changedSinceJudge: boolean;
}

/** What the controller asks the supervisor about, before the brain call. */
export interface BriefRequest {
  at: number;
  heardAt: number;
  turn: CandidateTurn;
  facts: CodeFacts;
}

/**
 * What the brain is told for one turn. Written by the policy (deterministic). The AI layer puts it
 * in the prompt as plain text; the policy enforces it again when the output comes back.
 */
export interface TurnBrief {
  /** False: do not call the brain (filler-only turn, the policy has ended, or the turn is a pure effect such as 'done' going to the judge). */
  callBrain: boolean;
  phase: InterviewPhase;
  strictness: InterviewerStyle['strictness'];
  /** Seconds left; null when untimed. */
  secLeft: number | null;
  /** The interviewer's open question with its exact spoken words and how long ago its playback ended. */
  pending: { ask: PendingAsk; line: string; secAgo: number } | null;
  /** The interviewer's last spoken line, verbatim; null before the opening ended. */
  lastLine: string | null;
  /** Layer 1 thinks the turn answers `pending` (it was finished after the question's playback and is not filler). */
  answersPending: boolean;
  /** The turn speaks to the interviewer: a question, a request, "is that okay", "line N", done, Ask. */
  addressed: boolean;
  /**
   * A reply is required (answersPending or addressed). A null or rejected brain reply then falls to layer 1's line.
   * v0.3 (lead decision at integration): the brain's verdict may relax a timing-only answersPending
   * (a deliberate silence when an explanation is cut off mid-sentence) ONLY when it carries nothing the
   * question asked for: a stated time/space under a complexity question, or an answerValue under
   * failingInput, keeps the reply owed. policy.brief() reports layer 1's view before the brain; the
   * brief recomputed at dispatch reports the combined one. An addressed turn is always answered.
   */
  mustReply: boolean;
  /** Speaking at all is allowed (false while the candidate thinks aloud or codes and nothing is addressed). */
  maySpeak: boolean;
  covered: CheckItem[];
  missing: CheckItem[];
  /** The next goal as one plain sentence ("Ask for the time and space complexity."); null when none. */
  nextGoal: string | null;
  /**
   * Wave 10: what follows from here, in one or two plain sentences, so the model can answer a
   * question about the interview itself ("is there another problem?", "what's next?"). E.g. "When
   * they say they are done you check the code against hidden tests; then you have 2 follow-up
   * questions about this problem. There is no second problem." The policy always sets it.
   */
  comesNext?: string;
  /** The only hint the reply may give (the rung's level and text); null = no hint allowed this turn. */
  hint: { level: number; rung: string } | null;
  /**
   * Plain English sentences of fact, exact values only. E.g.
   * "Hidden tests: 0 of 15 pass (code version 1).",
   * "On coins = [2], amount = 3 (expected -1) line 10 `dp[i] = min(dp[i] , dp[i - value] + 1)` raises IndexError: list index out of range.",
   * "Line 11 of the editor now: `return dp[amount]`. Python parses the code without a syntax error."
   */
  facts: string[];
  /**
   * What layer 1 would say for this turn right now: the fallback. When `mandatory` is true the move
   * is fixed (judge-pipeline questions, time lines, wrap-up, follow-ups) and the brain may only word
   * this line, keeping every number, input and line reference in it.
   */
  fallback: { move: InterviewerMove; say: string | null };
  /**
   * Intended: the brain is called only for closed candidate turns, so mandatory lines that come
   * from other events (the 'judged' ask, time warnings on 'tick', wrap-up on 'endPressed') are
   * always bank lines. `mandatory` is true only when the TURN itself triggers a fixed move (an
   * answer that completes the self-assessment, a follow-up that is due, the turn after time ran out).
   */
  mandatory: boolean;
  /**
   * The failing test the interviewer is asking about, as exact values (the same facts are also in
   * `facts` as a sentence). Set while `pending.ask` is 'failingInput', from PolicyView.lastJudge;
   * null otherwise. Both guards (the AI layer's and the policy's) ban agreement words (yes, right,
   * correct, exactly, sure, good) when the candidate's answerValue differs from `expected` or
   * `crashed` is true.
   */
  failing: { input: string; expected: string; crashed: boolean } | null;
}

/** What the brain's reply is for. The policy maps it to a move and counts it. */
export type BrainIntent =
  | 'ack'            // short acknowledgement, nothing asked: "Sure, go ahead and run it."
  | 'answer'         // answers a question about the problem from the notes
  | 'answerCode'     // about their code: a line, the syntax, the crash
  | 'confirm'        // reacts to an answer or an idea, then the next goal
  | 'probe'          // a guiding question about a crash or a claim that does not match the facts
  | 'correct'        // restates a fact of the problem they misread (never "wrong")
  | 'hint'           // the allowed rung only (brief.hint)
  | 'goAhead'
  | 'askComplexity'
  | 'askWalkthrough'
  | 'askEdgeCases'
  | 'rephraseLast'
  | 'encourage'
  /**
   * Wave 12: ends the interview: a short goodbye, nothing asked. Only in the wrap-up, when the
   * candidate has nothing more to ask or asks whether it is over. The policy answers it with effect
   * 'finish': the line is spoken, then the session ends and the report is built.
   */
  | 'close';

export const BRAIN_INTENTS: readonly BrainIntent[] = [
  'ack', 'answer', 'answerCode', 'confirm', 'probe', 'correct', 'hint', 'goAhead', 'askComplexity',
  'askWalkthrough', 'askEdgeCases', 'rephraseLast', 'encourage', 'close',
];

/**
 * The brain's output for one turn after the AI layer's schema check and CONTENT guards (no code, no
 * fix, no technique they have not named, no "wrong", at most 2 sentences / 35 words, no role
 * confusion). The POLICY guards (mustReply, maySpeak, hint cap, repeats, cooldowns) come after, in
 * the policy.
 */
export interface BrainVerdict {
  /** The turn as the candidate most likely said it: misheard words fixed, their grammar kept. */
  heard: string;
  /** What the turn mainly does, same labels as layer 1. */
  kind: UtteranceCategory;
  also: UtteranceCategory[];
  /** Answers the pending question (any attempt, right or wrong). false may relax TurnBrief.mustReply (see there). */
  answersPending: boolean;
  /** Same meaning as UtteranceInfo: the checklist logic reads these. */
  approach: ApproachMatch | null;
  time: string | null;
  space: string | null;
  edgeIds: string[];
  /** The value they say their code returns for the asked input ('-1'), normalised; else null. */
  answerValue: string | null;
  /** Line numbers of their code they referred to. */
  lineRefs: number[];
  act: 'silent' | 'reply';
  /** The words; null when act is 'silent' or the AI guard removed them (then guardNote says why). */
  say: string | null;
  intent: BrainIntent | null;
  /** Set by the AI layer's content guard when it removed `say` ('names a technique first', 'says wrong'). */
  guardNote: string | null;
}

/** The brain's output as the policy receives it. */
export interface BrainTurn {
  verdict: BrainVerdict;
  engine: BrainEngine;
  latencyMs: number;
  /** Lead mode: the interviewer model's decision (the verdict is then only a shell). */
  act?: InterviewerAct;
}
