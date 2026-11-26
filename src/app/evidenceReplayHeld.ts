// Wave 10 (the owner's decision: in hybrid mode layer 1 never words a reaction to what the candidate
// said): reading what a replay did with a turn that got no usable model words. The session asks the
// model again (`routing.brain.attempts` turn events with the same turn id, each `unanswered`), then
// adds one system line (at most one per 20 s), says nothing, and holds the turn over: the
// candidate's next turn within 60 s is read joined with it (its text starts with the held-over
// turn's own words). Exceptions where layer 1 still
// speaks on a turn: the judge, a fixed (mandatory) line, a replay of a line already said.

import { expect } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import type { TranscriptLine } from '@/contracts';
import { HARD_GUARDS, SOFT_GUARDS } from '@/session/policy/brainGuards';
import { GUARD_WHY } from '@/session/policy/unansweredWhy';
import { GIVE_UP_LINE, NO_ANSWER_LINE, OFFLINE_LINE, SYSTEM_LINE_GAP_MS } from '@/session/turnFlow';
import { HOLD_MAX_MS } from '@/session/turnJoin';
import type { PolicyStep, Replay } from './evidenceReplayDriver';
import { lines, replyToLine, turnSteps } from './evidenceReplayRead';
import type { TurnStep } from './evidenceReplayRead';

/** The system line after the last attempt: a miss (no model answer came), or words not used (silent or refused). */
export const HELD_LINE = { miss: GIVE_UP_LINE, noAnswer: NO_ANSWER_LINE, offline: OFFLINE_LINE } as const;
const HELD_TEXTS: readonly string[] = Object.values(HELD_LINE);

/** One candidate turn as the policy saw it: every turn event with its id (the attempts), in order. */
export interface TurnAttempts {
  id: string;
  attempts: TurnStep[];
}

export function turnsById(r: Replay): TurnAttempts[] {
  const out: TurnAttempts[] = [];
  for (const step of turnSteps(r)) {
    const last = out.at(-1);
    if (last && last.id === step.event.turn.id) last.attempts.push(step);
    else out.push({ id: step.event.turn.id, attempts: [step] });
  }
  return out;
}

export function attemptsOf(r: Replay, turnId: string): TurnStep[] {
  return turnSteps(r).filter((s) => s.event.turn.id === turnId);
}

/** Every attempt for the turn came back unanswered (the turn was held over, or still is). */
export function isHeldOver(r: Replay, turnId: string): boolean {
  const attempts = attemptsOf(r, turnId);
  return attempts.length > 0 && attempts.every((s) => s.decision.unanswered === true);
}

/** The policy's view before a step: right after the dispatch before it. */
export function viewBefore(r: Replay, step: PolicyStep): PolicyStep['view'] | undefined {
  const i = r.steps.indexOf(step);
  return i > 0 ? r.steps[i - 1]?.view : undefined;
}

/** Lines that a decision on another event than a turn said (the judge's results, a tick's line). */
function notReactions(r: Replay): Set<string> {
  return new Set(r.steps.flatMap((s) => (s.event.kind !== 'turn' && s.decision.say !== null ? [s.decision.say] : [])));
}

/** The transcript lines after the turn's own line, up to the candidate's next line. */
function linesAfter(r: Replay, turnId: string): TranscriptLine[] {
  const all = lines(r);
  const i = all.findIndex((l) => l.id === turnId);
  if (i < 0) return [];
  const next = all.slice(i + 1).findIndex((l) => l.who === 'you');
  return all.slice(i + 1, next < 0 ? undefined : i + 1 + next);
}

export interface HeldOver {
  attempts: TurnStep[];
  /** The turn's own words: its transcript line (a held-over part it was itself read with is not in it). */
  own: string;
  /** The wave-10 system lines after the turn's line, before the candidate's next line. */
  systemLines: TranscriptLine[];
  /** When such a line was shown in the 20 s before the turn's last attempt (then this turn adds none). */
  shownBefore: number | undefined;
  /** Interviewer lines after the turn's line that no other event said: a reaction to the turn. */
  reactions: TranscriptLine[];
  /** The next turn the policy read (a different turn id), if the replay has one. */
  next: TurnStep | undefined;
  /** The next turn closed within HOLD_MAX_MS of this one, so it is read joined with it. */
  joins: boolean;
}

export function heldOver(r: Replay, turnId: string): HeldOver {
  const attempts = attemptsOf(r, turnId);
  const after = linesAfter(r, turnId);
  const other = notReactions(r);
  const steps = turnSteps(r);
  const last = attempts.at(-1);
  const lastAt = last ? steps.indexOf(last) : -1;
  const systemLines = after.filter((l) => l.who === 'system' && HELD_TEXTS.includes(l.text));
  const at = last?.clockSec ?? 0;
  // When each earlier such line was shown: the clock second of its turn's last attempt (the
  // transcript's `t` is whole seconds, too coarse for the 20 s rule).
  const shownAt = turnsById(r).filter((t) => t.id !== turnId)
    .flatMap((t) => (linesAfter(r, t.id).some((l) => l.who === 'system' && HELD_TEXTS.includes(l.text)) ? [t.attempts.at(-1)?.clockSec ?? -Infinity] : []));
  const shownBefore = shownAt.filter((x) => x <= at && (at - x) * 1000 < SYSTEM_LINE_GAP_MS).at(-1);
  const next = lastAt < 0 ? undefined : steps.slice(lastAt + 1).find((s) => s.event.turn.id !== turnId);
  const closed = (id: string): number => r.closedAt.get(id) ?? 0;
  return {
    attempts,
    own: lines(r).find((l) => l.id === turnId)?.text ?? '',
    systemLines,
    shownBefore,
    reactions: after.filter((l) => l.who === 'interviewer' && !other.has(l.text)),
    next,
    joins: next !== undefined && (closed(next.event.turn.id) - closed(turnId)) * 1000 <= HOLD_MAX_MS,
  };
}

/**
 * What differs from the wave-10 expectation for a turn the model gave no usable words (third pass):
 * - every attempt (the routing's `attempts`, default 2) is `unanswered`, with nothing said, no
 *   effect, and the policy's view as before it;
 * - one system line follows the last attempt (`why`: which one; 'auto' = the one the session
 *   picks), unless such a line was already shown in the 20 s before (then none: at most one per
 *   SYSTEM_LINE_GAP_MS);
 * - no interviewer line reacts to the turn (bank words or any other);
 * - the candidate's next turn, when the replay has one, starts with this turn's OWN words (never a
 *   part this turn was itself read with) when it closes within HOLD_MAX_MS (60 s), else is read alone.
 */
export function heldProblems(
  r: Replay, turnId: string, why: keyof typeof HELD_LINE | 'auto', label = turnId, attempts = DEFAULT_ROUTING.brain.attempts,
): string[] {
  const held = heldOver(r, turnId);
  const out: string[] = [];
  // 'auto': the line the session picks, by whether the last attempt had a model answer at all.
  const which = why === 'auto' ? (held.attempts.at(-1)?.event.brain ? 'noAnswer' : 'miss') : why;
  if (held.attempts.length !== attempts) out.push(`${label}: ${held.attempts.length} attempts`);
  for (const a of held.attempts) {
    if (a.decision.unanswered !== true || a.decision.say !== null || a.decision.effects.length > 0) out.push(`${label}: attempt at ${a.at} answered`);
    if (JSON.stringify(a.view) !== JSON.stringify(viewBefore(r, a))) out.push(`${label}: attempt at ${a.at} changed the policy's view`);
  }
  const want = held.shownBefore !== undefined ? [] : [HELD_LINE[which]];
  const got = held.systemLines.map((l) => l.text);
  if (JSON.stringify(got) !== JSON.stringify(want)) out.push(`${label}: system lines ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  out.push(...held.reactions.map((l) => `${label}: reaction "${l.words ?? 'bank'}: ${l.text}"`));
  if (held.next) {
    const text = held.next.event.turn.text;
    const joined = held.own !== '' && text.startsWith(`${held.own} `);
    if (joined !== held.joins) out.push(`${label}: next turn ${held.joins ? 'not read with' : 'read with'} "${held.own}": "${text.slice(0, 120)}"`);
    // Never the part this turn was itself read with (an older held-over turn).
    const older = held.attempts[0]?.event.turn.text ?? '';
    if (older !== held.own && older.endsWith(held.own) && text.startsWith(older.slice(0, older.length - held.own.length).trim())) {
      out.push(`${label}: next turn carries an older held-over part`);
    }
  }
  return out;
}

/** `heldProblems` as an assertion. Returns the next turn the policy read (joined, or alone after 60 s). */
export function expectHeldOver(
  r: Replay, turnId: string, why: keyof typeof HELD_LINE | 'auto', label = turnId, attempts = DEFAULT_ROUTING.brain.attempts,
): TurnStep | undefined {
  expect(heldProblems(r, turnId, why, label, attempts)).toEqual([]);
  return heldOver(r, turnId).next;
}

// ---- fifth replay of wave 12 -----------------------------------------------------------------
// The owner: silence is the worse failure. A turn owed a reply that got no usable model words on
// any attempt is held over only when layer 1 has no words for it either; otherwise the final attempt
// (`finalAttempt: true`) says layer 1's own line (or hands the turn to the clarifier), never the
// model's refused words, and no system line follows.

/** The turn ended with layer 1's word on its final attempt, after earlier attempts left it unanswered. */
export function endsWithLastWord(r: Replay, turnId: string): boolean {
  const attempts = attemptsOf(r, turnId);
  const last = attempts.at(-1);
  return last !== undefined && last.event.finalAttempt === true && last.decision.unanswered !== true && last.decision.words !== 'brain'
    && (last.decision.say !== null || last.decision.effects.includes('answerQuestion'))
    && attempts.slice(0, -1).every((a) => a.decision.unanswered === true);
}

/** What differs from that expectation for a turn (empty when the turn ended with layer 1's word). */
export function lastWordProblems(r: Replay, turnId: string, label = turnId, attempts = DEFAULT_ROUTING.brain.attempts): string[] {
  const all = attemptsOf(r, turnId);
  const out: string[] = [];
  if (all.length !== attempts) out.push(`${label}: ${all.length} attempts`);
  for (const a of all.slice(0, -1)) {
    if (a.decision.unanswered !== true || a.decision.say !== null || a.decision.effects.length > 0) out.push(`${label}: attempt at ${a.at} answered`);
    if (JSON.stringify(a.view) !== JSON.stringify(viewBefore(r, a))) out.push(`${label}: attempt at ${a.at} changed the policy's view`);
  }
  if (!endsWithLastWord(r, turnId)) {
    const last = all.at(-1)?.decision;
    out.push(`${label}: the final attempt ${last ? `${last.unanswered === true ? 'unanswered' : `${last.words ?? 'bank'}: ${last.say ?? ''}`}` : 'missing'}`);
  }
  const shown = heldOver(r, turnId).systemLines.map((l) => l.text);
  if (shown.length > 0) out.push(`${label}: system lines ${JSON.stringify(shown)}`);
  return out;
}

/** `lastWordProblems` as an assertion. Returns the final attempt. */
export function expectLastWord(r: Replay, turnId: string, label = turnId, attempts = DEFAULT_ROUTING.brain.attempts): TurnStep | undefined {
  expect(lastWordProblems(r, turnId, label, attempts)).toEqual([]);
  return attemptsOf(r, turnId).at(-1);
}

/**
 * Lines layer 1 worded as a reaction to a turn in hybrid mode: a turn decision that says a line in
 * bank words, other than the exceptions (the judge, a mandatory line by layer 1's own brief, a replay,
 * and, since the fifth replay of wave 12, the final attempt of a turn whose model words were gone:
 * layer 1's line then stands in for silence).
 */
export function bankReactions(r: Replay): string[] {
  return turnSteps(r).filter((s) => {
    const d = s.decision;
    if (d.say === null || d.words === 'brain') return false;
    if (d.effects.includes('judge') || d.move === 'repeat' || d.replayRate !== null) return false;
    if (s.event.finalAttempt === true) return false;
    const brief = r.briefs.find((b) => b.at === s.event.at && b.turnText === s.event.turn.text)?.brief;
    return brief?.mandatory !== true;
  }).map((s) => `${s.event.at}: "${s.event.turn.text}" → ${s.decision.move}: ${s.decision.say ?? ''}`);
}

// ---- wave 12 ---------------------------------------------------------------------------------
// Decision P2: a soft guard refuses the model's words once with its reason (`unanswered`, so the
// session asks again), and the final attempt (`finalAttempt: true`, S1) uses them; a hard guard
// never lets them be said. Decision P3: a hint the model wants is left unanswered once with a reason
// that says a hint is coming, and the next attempt's brief allows the next rung.

/** The reasons (`Decision.unansweredWhy`) of the soft guards, as the model reads them. */
export const SOFT_WHY: readonly string[] = SOFT_GUARDS.map((g) => GUARD_WHY[g]);
/** The reasons of the hard guards (the words are never said, on any attempt). */
export const HARD_WHY: readonly string[] = HARD_GUARDS.map((g) => GUARD_WHY[g]);

/** The attempt that decided each turn: its last one (a soft refusal adds an attempt before it). */
export function decidedSteps(r: Replay): TurnStep[] {
  return turnsById(r).flatMap((t) => t.attempts.slice(-1));
}

/**
 * Problems with the attempts BEFORE the deciding one of each turn: each must be unanswered with
 * nothing said, no effect, the policy's view unchanged, not the final attempt, and a reason that
 * `allowed` accepts (wave 12: a soft guard's reason; wave 10: no usable words).
 */
export function earlierAttemptProblems(r: Replay, allowed: (why: string) => boolean): string[] {
  const out: string[] = [];
  for (const { attempts } of turnsById(r)) {
    for (const a of attempts.slice(0, -1)) {
      const d = a.decision;
      const what = `${a.at} "${a.event.turn.text.slice(0, 60)}"`;
      if (d.unanswered !== true || d.say !== null || d.effects.length > 0) out.push(`${what}: an earlier attempt was answered`);
      if (a.event.finalAttempt === true) out.push(`${what}: an earlier attempt was the final one`);
      if (!allowed(d.unansweredWhy ?? '')) out.push(`${what}: asked again because "${d.unansweredWhy ?? ''}"`);
      if (JSON.stringify(a.view) !== JSON.stringify(viewBefore(r, a))) out.push(`${what}: an earlier attempt changed the policy's view`);
    }
  }
  return out;
}

/**
 * Wave 12, P2: the model's words for the turn were refused once by a soft guard (`why`: the reason
 * the model reads), then said on the final attempt, in the model's words, with no system line.
 * Returns the deciding attempt.
 */
export function expectRefusedOnceThenSaid(r: Replay, turnId: string, why: string, label = turnId): TurnStep {
  const attempts = attemptsOf(r, turnId);
  expect(attempts.length, `${label}: attempts`).toBe(DEFAULT_ROUTING.brain.attempts);
  const [first] = attempts;
  const last = attempts.at(-1);
  if (!first || !last) throw new Error(`${label}: no attempts`);
  expect({
    unanswered: first.decision.unanswered, why: first.decision.unansweredWhy, say: first.decision.say,
    effects: first.decision.effects, final: first.event.finalAttempt === true,
  }, `${label}: the first attempt`).toEqual({ unanswered: true, why, say: null, effects: [], final: false });
  expect(first.view, `${label}: the refusal changed the policy's view`).toEqual(viewBefore(r, first));
  expect({ unanswered: last.decision.unanswered === true, words: last.decision.words, final: last.event.finalAttempt }, `${label}: the final attempt`)
    .toEqual({ unanswered: false, words: 'brain', final: true });
  const said = last.decision.say;
  expect(said, `${label}: the words said`).not.toBeNull();
  expect(replyToLine(r, turnId).map((l) => [l.words, l.text]), `${label}: the line`).toContainEqual(['brain', said]);
  expect(heldOver(r, turnId).systemLines.map((l) => l.text), `${label}: no system line`).toEqual([]);
  return last;
}

/**
 * Wave 10, decision 2: a silent verdict on the second attempt for a turn that is not owed a reply
 * (layer 1's own reading did not take it as addressed, and the silent verdict says it does not answer
 * the open question) is the model's reading, given twice: the silence stands. The first attempt is
 * unanswered, the second is decided with no line, and there is no system line and no reaction.
 */
export function expectSilenceStands(r: Replay, turnId: string, label = turnId, attempts = DEFAULT_ROUTING.brain.attempts): void {
  const held = heldOver(r, turnId);
  expect(held.attempts.length, `${label}: attempts`).toBe(attempts);
  expect(held.attempts.slice(0, -1).every((a) => a.decision.unanswered === true), `${label}: unanswered before the last`).toBe(true);
  const last = held.attempts.at(-1);
  expect({ unanswered: last?.decision.unanswered ?? false, say: last?.decision.say, verdict: last?.event.brain?.verdict.act }, `${label}: the last attempt`)
    .toEqual({ unanswered: false, say: null, verdict: 'silent' });
  expect(held.systemLines.map((l) => l.text), `${label}: no system line`).toEqual([]);
  expect(held.reactions.map((l) => l.text), `${label}: no reaction`).toEqual([]);
}
