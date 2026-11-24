// The policy engine: one state, one synchronous dispatch. No timers, no Date, no randomness, no
// I/O: time enters only through event.at, so the same events always give the same decisions.

import type { InterviewerMove, Policy, PolicyEvent, PolicyInit, TurnBrief } from '@/contracts';
import { openingLine } from '../lines';
import { onCodeChanged } from './approach';
import { computeBrief } from './brief';
import { onDone } from './done';
import { countComplexityAsk } from './parking';
import { onJudged, onReviewed, onRun } from './pipeline';
import { before, onFloor, onSpoken, remember } from './spoken';
import { createState, markActivity, setPending, toView } from './state';
import type { State } from './state';
import { onTurnEvent } from './supervise';
import { cutOffTick } from './cutOff';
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

/** Events whose lines nobody asked for right now: they wait for the floor (v0.3). */
const UNPROMPTED_EVENTS: ReadonlySet<PolicyEvent['kind']> = new Set<PolicyEvent['kind']>(['tick', 'codeChanged']);

/**
 * When the candidate did what the event reports. Only an utterance or a turn can be older than its
 * event: it was heard, then waited its turn. A missing or impossible `heardAt` is the event time.
 */
function heardAt(event: PolicyEvent | null | undefined, at: number): number {
  if ((event?.kind !== 'utterance' && event?.kind !== 'turn') || !Number.isFinite(event.heardAt)) return at;
  return Math.min(event.heardAt, at);
}

/** Handles the event; returns true when it was a turn that required a reply. */
function handle(s: State, t: Turn, event: PolicyEvent): boolean {
  switch (event.kind) {
    case 'start':
      return false;
    case 'utterance':
      s.handlingHeard = event.heardAt;
      try {
        onUtterance(s, t, event.info);
      } finally {
        s.handlingHeard = null;
      }
      return false;
    case 'ask':
      s.v3.cutOff = null;
      // Ctrl+Enter or the chip: whatever the line was taken as, answer it as a question.
      markActivity(s, t.at);
      if (s.pending === 'checkIn') setPending(s, null, t.at);
      t.out.tag = 'question';
      answerQuestion(s, t);
      return false;
    case 'codeChanged':
      onCodeChanged(s, t, Number(event.lines) || 0, Number(event.chars) || 0);
      return false;
    case 'run':
      onRun(s, t);
      return false;
    case 'doneButton':
      s.v3.cutOff = null;
      if (s.phase === 'followUp') doneWithFollowUp(s, t);
      else onDone(s, t, false);
      return false;
    case 'judged':
      onJudged(s, t, event.version, event.result);
      return false;
    case 'reviewed':
      onReviewed(s, t, event.version, event.review);
      return false;
    case 'followUpAsked':
      onFollowUpAsked(s, t, event.index);
      return false;
    case 'tick': {
      // A half sentence nothing followed is answered first: it is a reply, owed like one.
      const owed = cutOffTick(s, t);
      if (owed !== null) return owed;
      onTick(s, t);
      return false;
    }
    case 'endPressed':
      s.v3.cutOff = null;
      onEndPressed(s, t);
      return false;
    case 'turn':
      return onTurnEvent(s, t, event)?.mustReply ?? false;
    case 'spoken':
      onSpoken(s, t.at, event.move, event.line, event.outcome);
      return false;
    case 'floor':
      onFloor(s, t.at, event.open);
      return false;
    default:
      return false;
  }
}

function isV3(event: PolicyEvent): boolean {
  return event.kind === 'turn' || event.kind === 'spoken' || event.kind === 'floor';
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
      if (isV3(event)) s.v3.on = true;
      const lastSaid = s.lastSay;
      const b = before(s);
      syncClock(s, at);
      const mustReply = handle(s, t, event);
      if (t.out.say !== null && t.out.say === lastSaid && QUESTIONS.has(t.out.move)) {
        hooks.onRepeatedQuestion?.(t.out.say);
        t.out.move = 'silent';
        t.out.say = null;
        t.out.rephrase = 'none';
        t.out.hintLevel = null;
      }
      if (s.v3.on) {
        // Every v0.3 decision says where its words come from and whether it waits for the floor.
        t.out.rephrase = 'none';
        t.out.words ??= 'bank';
        t.out.intent ??= null;
        t.out.unprompted = UNPROMPTED_EVENTS.has(event.kind) && t.out.move !== 'silent';
        countComplexityAsk(s, t.out, b.phase);
        remember(s, event, t.out, b, mustReply);
      }
      return t.out;
    },
    view: () => toView(s),
    brief(request): TurnBrief {
      return computeBrief(s, request).brief;
    },
  };
}
