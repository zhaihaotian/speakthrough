// The policy engine: one state, one synchronous dispatch. No timers, no Date, no randomness, no
// I/O: time enters only through event.at, so the same events always give the same decisions.

import type { InterviewerMove, Policy, PolicyEvent, PolicyInit, TurnBrief } from '@/contracts';
import { openingLine } from '../lines';
import { onCodeChanged } from './approach';
import { onDone } from './done';
import { onJudged, onReviewed, onRun } from './pipeline';
import { createState, markActivity, setPending, toView } from './state';
import type { State } from './state';
import { onTick, syncClock } from './tick';
import { newTurn, say } from './turn';
import type { Turn } from './turn';
import { answerQuestion, onUtterance } from './utterance';
import { doneWithFollowUp, onEndPressed, onFollowUpAsked } from './wrap';

export interface EngineHooks {
  /**
   * Called when the last-resort guard had to drop a line because it was the question asked just
   * before. The rules are written so this never happens; tests pass a hook that throws.
   */
  onRepeatedQuestion?: (line: string) => void;
}

/** Moves that ask the candidate for something. The same one is never said twice in a row. */
const QUESTIONS: ReadonlySet<InterviewerMove> = new Set<InterviewerMove>([
  'askApproachFirst', 'askComplexity', 'challengeComplexity', 'pushOptimize', 'askWalkthrough', 'checkIn',
  'hint', 'scopeCut', 'askFailingInput', 'pointAtBug', 'askOtherCases', 'selfAssess', 'wrapUp',
]);

/**
 * When the candidate did what the event reports. Only an utterance can be older than its event:
 * it was heard, then waited its turn. A missing or impossible `heardAt` is the event time.
 */
function heardAt(event: PolicyEvent | null | undefined, at: number): number {
  if (event?.kind !== 'utterance' || !Number.isFinite(event.heardAt)) return at;
  return Math.min(event.heardAt, at);
}

function handle(s: State, t: Turn, event: PolicyEvent): void {
  switch (event.kind) {
    case 'start':
      return;
    case 'utterance':
      s.handlingHeard = event.heardAt;
      try {
        onUtterance(s, t, event.info);
      } finally {
        s.handlingHeard = null;
      }
      return;
    case 'ask':
      // Ctrl+Enter or the chip: whatever the line was taken as, answer it as a question.
      markActivity(s, t.at);
      if (s.pending === 'checkIn') setPending(s, null, t.at);
      t.out.tag = 'question';
      answerQuestion(s, t);
      return;
    case 'codeChanged':
      onCodeChanged(s, t, Number(event.lines) || 0, Number(event.chars) || 0);
      return;
    case 'run':
      onRun(s, t);
      return;
    case 'doneButton':
      if (s.phase === 'followUp') doneWithFollowUp(s, t);
      else onDone(s, t, false);
      return;
    case 'judged':
      onJudged(s, t, event.version, event.result);
      return;
    case 'reviewed':
      onReviewed(s, t, event.version, event.review);
      return;
    case 'followUpAsked':
      onFollowUpAsked(s, t, event.index);
      return;
    case 'tick':
      onTick(s, t);
      return;
    case 'endPressed':
      onEndPressed(s, t);
      return;
    default:
  }
}

export function createEngine(init: PolicyInit, hooks: EngineHooks = {}): Policy {
  const s = createState(init);
  return {
    dispatch(event) {
      // Event times never run backwards, whatever the caller's clock does.
      const at = Number.isFinite(event?.at) ? Math.max(event.at, s.now) : s.now;
      const t = newTurn(at, heardAt(event, at));
      // Before start and after finish nothing counts, not even for the clock.
      if (!event || s.ended || (!s.started && event.kind !== 'start')) return t.out;
      s.now = at;
      if (!s.started) {
        s.started = true;
        s.phase = 'discussing';
        s.lastActivityAt = at;
        say(s, t, 'opening', openingLine(s.problem.spoken ?? '', s.cfg.totalSec), 'none');
        return t.out;
      }
      const lastSaid = s.lastSay;
      syncClock(s, at);
      handle(s, t, event);
      if (t.out.say !== null && t.out.say === lastSaid && QUESTIONS.has(t.out.move)) {
        hooks.onRepeatedQuestion?.(t.out.say);
        t.out.move = 'silent';
        t.out.say = null;
        t.out.rephrase = 'none';
        t.out.hintLevel = null;
      }
      return t.out;
    },
    view: () => toView(s),
    // ITER2-STUB(policy): the supervisor's brief (docs/briefs/iter2/policy.md). Neutral until built:
    // callBrain false, so no brain call is ever made from it.
    brief(): TurnBrief {
      return {
        callBrain: false, phase: s.phase, strictness: init.style.strictness, secLeft: null, pending: null, lastLine: null,
        answersPending: false, addressed: false, mustReply: false, maySpeak: false, covered: [], missing: [],
        nextGoal: null, hint: null, facts: [], fallback: { move: 'silent', say: null }, mandatory: false, failing: null,
      };
    },
  };
}
