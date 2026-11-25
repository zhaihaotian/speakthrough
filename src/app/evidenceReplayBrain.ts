// Wave 10 (the owner's decision: in hybrid mode layer 1 never words a reaction): the evidence
// replay's default model for track-S turns the fixture does not script.
//
// Before wave 10 an unscripted turn was a brain miss and the policy answered it with layer 1's line.
// Now a miss is `unanswered` (asked again, then one system line and the turn held over), so a replay
// whose subject is not the miss would change shape on every unscripted turn. This model answers such
// a turn with usable words built from the turn: layer 1's own reading of it (the turn's `info`, as
// the policy's brief request carried it) and layer 1's line for it (`brief.fallback.say`) as the
// model's `say` (or silence when layer 1 alone is silent). When layer 1's line is a clarification
// (move 'answer' with no line: the clarifier effect), the words are what the rule-only clarifier
// answers, as the old fallback's effect said them. That is what the old fallback produced, so
// the rest of the replay keeps its shape; the words are labelled 'brain' and still pass the policy's
// guards. Replays whose subject IS the miss (A20, A21, the bad-verdict matrices) turn it off
// (`ReplayOptions.unscripted: 'miss'`) or override the brain per turn.

import type { BrainIntent, BrainVerdict, CandidateTurn, InterviewerMove, TaskIO } from '@/contracts';
import { sameQuestion } from '@/session/policy/cues';

/** How many recent interviewer lines the policy's repeat guard looks at (supervise.ts `repeatSet`). */
const RECENT_LINES = 3;

/**
 * Layer 1 may ask its open question again (the complexity question a second time after a bare
 * answer); a model must not say the same question sentence again (the guard "repeats a recent
 * question"). So the default model words the same ask with more of its own words, as a model would.
 */
function reworded(say: string, input: TaskIO['interviewerTurn']['in']): string {
  const recent = [...input.recent.filter((t) => t.who === 'interviewer').slice(-RECENT_LINES).map((t) => t.text), input.brief.lastLine ?? ''];
  if (!recent.some((line) => sameQuestion(line, say))) return say;
  const again = say.replace(/([^.?!]*)\?\s*$/, (_, q: string) => ` Coming back to it once more, in terms of the input size: ${q.trim().replace(/^(?:and|so)\s+/i, '').replace(/^./, (c) => c.toLowerCase())}?`).trim();
  return recent.some((line) => sameQuestion(line, again)) ? say : again;
}

/** The intent whose move (the policy's INTENT_MOVE) is layer 1's move, so the asking state stays layer 1's. */
const MOVE_INTENT: Partial<Record<InterviewerMove, BrainIntent>> = {
  ack: 'ack', answer: 'answer', answerCode: 'answerCode', react: 'confirm', probe: 'probe', restate: 'correct',
  hint: 'hint', goAhead: 'goAhead', askComplexity: 'askComplexity', askWalkthrough: 'askWalkthrough',
  askOtherCases: 'askEdgeCases', rephraseLast: 'rephraseLast', encourage: 'encourage',
  // Moves with no intent of their own: the nearest one (mandatory moves keep layer 1's move anyway).
  timeAnswer: 'answer', askApproachFirst: 'confirm', challengeComplexity: 'probe', pushOptimize: 'probe',
  askFailingInput: 'probe', pointAtBug: 'probe', ackFollowUp: 'ack', checkIn: 'encourage',
};

/** Layer 1's reading of each turn the policy was asked to brief, by the turn's text. */
export class TurnReadings {
  private readonly byText = new Map<string, CandidateTurn['info']>();

  note(turn: CandidateTurn): void {
    this.byText.set(turn.text, turn.info);
  }

  /**
   * The verdict a model that agrees with layer 1 gives for this turn; null when the turn was never
   * briefed. `clarify` words a clarification (the rule-only clarifier).
   */
  async verdict(input: TaskIO['interviewerTurn']['in'], clarify: (question: string) => Promise<string>): Promise<BrainVerdict | null> {
    const info = this.byText.get(input.turn.heard);
    if (!info) return null;
    const { brief } = input;
    const line = brief.fallback.say ?? (brief.fallback.move === 'answer' ? await clarify(input.turn.heard) : null);
    const say = line === null ? null : reworded(line, input);
    return {
      heard: input.turn.heard, kind: info.category, also: info.also, answersPending: brief.answersPending,
      approach: info.approach, time: info.time, space: info.space, edgeIds: info.edgeIds, answerValue: null,
      lineRefs: [], act: say === null ? 'silent' : 'reply', say,
      intent: say === null ? null : MOVE_INTENT[brief.fallback.move] ?? 'ack', guardNote: null,
    };
  }
}
