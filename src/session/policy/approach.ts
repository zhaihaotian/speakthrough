// Everything before the code is right: the approach the candidate proposes, the complexity they
// claim for it, the go-ahead, and what happens when they start typing (SPEC 4.3).
//
// Two things a real interviewer never does, and neither does this file: ask for the brute force to
// be written, and say "wrong". A weak approach gets "Can you do better?"; a broken one gets "Can
// you walk me through that with the example?".

import type { ApproachMatch, PendingAsk } from '@/contracts';
import { compareBigO } from '@/shared/bigO';
import {
  askApproachFirstLine, askComplexityLine, askWalkthroughIdeaLine, challengeComplexityLine, goAheadLine,
  goAheadSureLine, pushAgainLine, pushOptimizeLine, speakable,
} from '../lines';
import { commitApproach } from './checks';
import { giveHint } from './hints';
import { parkComplexity } from './parking';
import {
  DIMS, DONE_SETTLE_SEC, PUSH_BEFORE_CODING_MAX, approachKey, belowScopeCut, findApproach, isRealEdit,
  isComplexityAsk, markActivity, owe, setPending,
} from './state';
import type { Dim, State } from './state';
import { ask, isFresh, say } from './turn';
import type { Turn } from './turn';

// ---- Complexity claims against what the approach (or the reviewed code) really costs ----

function expectedComplexity(s: State): Record<Dim, string> | null {
  // After the tests pass, the cloud review of the actual code is the reference.
  if (s.phase === 'afterDone' && s.review.settled && s.review.value) {
    return { time: s.review.value.time, space: s.review.value.space };
  }
  // Before any code exists, a claim is about the approach just described. Once they are coding the
  // approach may have moved on without being announced, so a stale label is not held against them.
  if (!s.approachFresh || !s.approach) return null;
  const known = findApproach(s, s.approach.id);
  return known ? { time: known.time, space: known.space } : null;
}

/** "Are you sure about the time complexity?" Once per claim, and never twice in a row. */
export function maybeChallenge(s: State, t: Turn): boolean {
  const expected = expectedComplexity(s);
  if (!expected) return false;
  for (const dim of DIMS) {
    const claim = s.claims[dim];
    if (!claim) continue;
    const order = compareBigO(claim.value, expected[dim]);
    if (order === null || order === 0) continue;
    const key = `${dim}:${claim.value}`;
    const line = challengeComplexityLine(dim);
    if (s.challenged.includes(key) || !isFresh(s, line)) continue;
    s.challenged.push(key);
    owe(s, dim, t.at);
    ask(s, t, 'challengeComplexity', line, 'confirmComplexity');
    return true;
  }
  return false;
}

/** True when every stated dimension agrees with the reference; false when unknown or different. */
export function claimsConfirmed(s: State): boolean {
  const expected = expectedComplexity(s);
  if (!expected) return false;
  return DIMS.every((dim) => {
    const claim = s.claims[dim];
    return claim !== null && compareBigO(claim.value, expected[dim]) === 0;
  });
}

// ---- Go-ahead and "can you do better?" ----

function giveGoAhead(s: State, t: Turn, match: ApproachMatch, line: string): void {
  s.gate = null;
  setPending(s, null, t.at);
  // One go-ahead per approach; any optimal approach shares one, they are the same answer.
  const slot = match.quality === 'optimal' ? 'optimal' : approachKey(match);
  if (s.goAheadFor.includes(slot)) return;
  s.goAheadFor.push(slot);
  say(s, t, 'goAhead', line);
}

function pushBeforeCoding(s: State, t: Turn, match: ApproachMatch): void {
  s.gate = null;
  if (belowScopeCut(s, t.at)) {
    giveGoAhead(s, t, match, goAheadLine());
    return;
  }
  // The first push is the plain question; a later one names the wasted work if the notes have it.
  const line = s.pushesBeforeCoding === 0
    ? pushOptimizeLine()
    : pushAgainLine(speakable(findApproach(s, match.id)?.nudge));
  s.pushedFor.push(approachKey(match));
  s.pushesBeforeCoding += 1;
  ask(s, t, 'pushOptimize', line, 'optimize');
}

function release(s: State, t: Turn, then: 'goAhead' | 'push'): void {
  const match = s.approach;
  s.gate = null;
  if (!match) return;
  // The go-ahead waited for a complexity that was asked for and never came: open the gate without
  // agreeing to one (lead decision 4). The question comes back after the code passes.
  if (then === 'goAhead' && s.claims.time === null && s.complexityAskedBeforeCoding) {
    parkComplexity(s, t);
    return;
  }
  if (then === 'goAhead') giveGoAhead(s, t, match, goAheadLine());
  else pushBeforeCoding(s, t, match);
}

/** Go ahead (or push) once the time complexity is on the table; ask for it first, but only once. */
function whenComplexityKnown(s: State, t: Turn, then: 'goAhead' | 'push'): void {
  if (maybeChallenge(s, t)) {
    s.gate = then;
    return;
  }
  // v0.3: a question whose line was dropped (the candidate went on talking, wave 6 decision 4) was
  // never heard, so it is asked now; the count of asks before the pass is taken back with the line.
  const unheard = s.v3.on && s.v3.complexityAsks === 0;
  if (s.claims.time === null && (!s.complexityAskedBeforeCoding || unheard) && s.phase === 'discussing') {
    s.complexityAskedBeforeCoding = true;
    s.gate = then;
    owe(s, 'time', t.at);
    if (s.claims.space === null) {
      owe(s, 'space', t.at);
      ask(s, t, 'askComplexity', askComplexityLine('both', false), 'complexity');
    } else {
      ask(s, t, 'askComplexity', askComplexityLine('time', false), 'timeComplexity');
    }
    return;
  }
  release(s, t, then);
}

/** The candidate answered a complexity question (or a challenge) before coding. */
export function releaseGate(s: State, t: Turn): void {
  const then = s.gate;
  if (!then) return;
  if (maybeChallenge(s, t)) return;
  release(s, t, then);
}

// ---- The approach itself ----

/**
 * The candidate describes how they would solve it. `asked` is what the interviewer was waiting for
 * when they said it; `wantsToCode` is true when the same utterance announces they will start.
 */
export function onApproach(
  s: State, t: Turn, raw: ApproachMatch | null, wantsToCode: boolean, asked: PendingAsk | null,
): void {
  const match: ApproachMatch = raw ?? { id: null, quality: 'unclear' };
  const solid = match.quality === 'optimal' || match.quality === 'better' || match.quality === 'brute';
  // An approach given in reply to a question deserves a reply, even with code already on the screen.
  // "Walk me through your approach" is settled by the approach whenever they described it, also
  // when that was while the request was still on its way.
  const answering = asked === 'approach' || asked === 'optimize' || asked === 'checkIn' || s.pending === 'approach';
  s.discussed = true;

  // While they are coding (or we are past it), approach talk is narration: listen, keep up, say nothing.
  if (s.phase !== 'discussing' && !answering) {
    if (solid) commitApproach(s, t, match, { cover: true });
    return;
  }
  if (s.pending === 'approach') setPending(s, null, t.at);

  if (!solid) {
    if (!s.ideaWalkAsked) {
      s.ideaWalkAsked = true;
      s.gate = null;
      ask(s, t, 'askWalkthrough', askWalkthroughIdeaLine(), 'walkthrough');
    } else if (match.quality === 'wrong') {
      // A second approach that does not hold up: stop asking, start helping.
      giveHint(s, t);
    }
    return;
  }

  commitApproach(s, t, match, { cover: true });
  s.approachFresh = s.phase === 'discussing';

  if (match.quality === 'optimal') {
    whenComplexityKnown(s, t, 'goAhead');
    return;
  }

  // Brute force or better-but-not-optimal.
  if (s.pushedFor.includes(approachKey(match)) || s.judge.pushes > 0) {
    // Already pushed on this one (or on the code itself): they are staying with it.
    if (wantsToCode) giveGoAhead(s, t, match, goAheadSureLine());
    return;
  }
  if (belowScopeCut(s, t.at) || s.pushesBeforeCoding >= PUSH_BEFORE_CODING_MAX) {
    // Short on time, or pushed enough: a working solution beats a perfect plan.
    giveGoAhead(s, t, match, goAheadLine());
    return;
  }
  whenComplexityKnown(s, t, 'push');
}

/** "Let me start coding." */
export function onStartCoding(s: State, t: Turn): void {
  if (s.phase !== 'discussing') return;
  // "Let me start coding" while the complexity question is still open: no "Sure" for it.
  if (s.v3.on && s.approach && s.claims.time === null && (s.gate !== null || isComplexityAsk(s.pending))) {
    parkComplexity(s, t);
    return;
  }
  if (s.approach) {
    giveGoAhead(s, t, s.approach, goAheadSureLine());
    return;
  }
  askApproachFirst(s, t);
}

export function askApproachFirst(s: State, t: Turn): void {
  // Strict interviewers stop you once; collaborative ones let you run and note it in the report
  // (the approach item stays uncovered). An approach we could not follow counts as discussed.
  if (!s.cfg.strict || s.approachAsked || s.discussed || s.approach || s.judge.version > 0) return;
  if (s.v3.on) {
    // v0.3: never over an open turn (asked on a later tick instead), and never after plan talk.
    s.v3.approachFirstDue = false;
    if (s.v3.approachTalk) return;
    if (s.v3.floorOpen) {
      s.v3.approachFirstDue = true;
      return;
    }
  }
  s.approachAsked = true;
  s.approachAskedAt = t.at;
  ask(s, t, 'askApproachFirst', askApproachFirstLine(), 'approach');
  // The interviewer stopped the coding to hear the plan: what they say now is discussed, not narrated.
  if (s.v3.on) s.phase = 'discussing';
}

export function isSubstantial(s: State, lines: number, chars: number): boolean {
  return chars >= s.cfg.starterChars + 40 || lines >= s.cfg.starterLines + 2;
}

/** The editor content changed. */
export function onCodeChanged(s: State, t: Turn, lines: number, chars: number): void {
  markActivity(s, t.at);
  s.everEdited = true;
  s.lastEditAt = t.at;
  // A dropped crash line that quotes the code would read out a line that may no longer be there
  // (N5, review m4): the next failing-input reply speaks about the run as it is instead.
  if (s.v3.reask?.pending === 'failingInput' && s.v3.reask.line.includes('`')) s.v3.reask = null;
  s.codeSize = { lines, chars };
  // Anything verified before a real edit is stale. Fixing a typo does not undo a walkthrough.
  if (isRealEdit(s.sizeAtVerify, lines, chars)) s.verifiedSinceEdit = false;
  const substantial = isSubstantial(s, lines, chars);
  const firstRealCode = substantial && !s.codedSubstantially;
  if (substantial) s.codedSubstantially = true;
  // They went back to typing instead of answering the check-in: no longer stuck.
  if (s.pending === 'checkIn') setPending(s, null, t.at);

  if (s.phase === 'afterDone') {
    if (t.at - s.judge.doneAt <= DONE_SETTLE_SEC) {
      // The controller reports edits a moment late: this is still the code they said was done.
      s.judge.sizeAtDone = s.codeSize;
    } else if (isRealEdit(s.judge.sizeAtDone, lines, chars)) {
      // A real edit after "I'm done" means the result in hand no longer describes the code.
      s.judge.result = null;
      s.review.wantedSince = null;
      s.phase = 'coding';
      setPending(s, null, t.at);
    }
    return;
  }
  // A stray keystroke is not "coding" yet; real code is, and so is any edit after the go-ahead or
  // after a judged version.
  // v0.3: while the plan they were asked for is still coming, typing does not end the discussion.
  const planAsked = s.v3.on && s.approachAsked && s.pending === 'approach';
  if (s.phase === 'discussing' && !planAsked && (substantial || s.goAheadFor.length > 0 || s.judge.version > 0)) {
    s.phase = 'coding';
    s.gate = null;
    s.approachFresh = false;
    // v0.3: they chose to code with the complexity question open. It waits for the passing code;
    // left pending, every sentence they narrate would be taken as a (non-)answer to it.
    if (s.v3.on && isComplexityAsk(s.pending)) {
      s.v3.complexityParked = true;
      setPending(s, null, t.at);
    }
  }
  // The "approach first" rule also fires when they simply start typing real code.
  if (firstRealCode && s.phase === 'coding') askApproachFirst(s, t);
}
