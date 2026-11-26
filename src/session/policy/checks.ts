// Recorders for the seven checklist items (SPEC 4.2): each keeps the facts in State and writes the
// short human detail the checklist card and the report show. Covered in any order, by whom, when.

import type { ApproachMatch, CheckState, JudgeSummary } from '@/contracts';
import { compareBigO } from '@/shared/bigO';
import { prettyBigO } from '../lines';
import { DIMS, approachKey, findApproach, heardAfter } from './state';
import type { Dim, EdgeHow, State } from './state';
import { check } from './turn';
import type { Turn } from './turn';

function plural(n: number, word: string): string {
  return n === 1 ? `${n} ${word}` : `${n} ${word}s`;
}

// ---- 1. Clarified the problem ----

export function coverClarify(s: State, t: Turn): void {
  s.clarifyCount += 1;
  check(s, t, 'clarify', {
    // Keep the moment of the first question: asking early is what the report rewards.
    at: s.checklist.clarify?.at ?? t.at,
    by: 'candidate',
    detail: s.clarifyCount === 1 ? 'you asked' : `you asked ${s.clarifyCount} questions`,
  });
}

// ---- 2. Approach agreed ----

export function approachName(s: State, match: ApproachMatch): string {
  const known = findApproach(s, match.id);
  if (known) return known.name;
  if (match.quality === 'optimal') return 'an optimal approach';
  if (match.quality === 'brute') return 'brute force';
  return 'a faster approach';
}

function approachDetail(s: State): string {
  const parts = [s.approachPath.join(' → ')];
  const straight = s.approachPath.length === 1 && s.approach?.quality === 'optimal'
    && s.approachBy === 'candidate' && s.checklist.hintsUsed === 0;
  if (straight) parts.push('you went straight to it');
  if (s.approachBy === 'interviewer') parts.push('when asked');
  if (s.checklist.hintsUsed > 0) parts.push(plural(s.checklist.hintsUsed, 'hint'));
  return parts.join(' · ');
}

/**
 * A complexity the candidate stated for an approach they have since improved on is not a mistake
 * about the new one, it is just old: drop it, so it is asked for again instead of challenged. A
 * claim that is better than what they ended up with stays, and is theirs to defend.
 */
function dropStaleClaims(s: State, t: Turn, was: Record<Dim, string> | null, now: Record<Dim, string> | null): void {
  if (!was || !now) return;
  let dropped = false;
  for (const dim of DIMS) {
    const claim = s.claims[dim];
    if (!claim) continue;
    const fittedOld = compareBigO(claim.value, was[dim]) === 0;
    const worseThanNew = (compareBigO(claim.value, now[dim]) ?? 0) > 0;
    if (fittedOld && worseThanNew) {
      s.claims[dim] = null;
      dropped = true;
    }
  }
  if (dropped) refreshComplexity(s, t);
}

/**
 * The candidate commits to an approach (brute, better or optimal). `actual` is the complexity of
 * the code when the cloud review supplied it; otherwise the problem's notes for that approach are used.
 */
export function commitApproach(
  s: State, t: Turn, match: ApproachMatch, opts: { cover: boolean; actual?: Record<Dim, string> },
): void {
  const previous = s.approach;
  // Two optimal variants are the same answer as far as the interview goes: no new step on the path.
  const sameAnswer = previous !== null
    && (approachKey(previous) === approachKey(match) || (previous.quality === 'optimal' && match.quality === 'optimal'));
  const changed = !sameAnswer;
  if (changed) {
    const before = findApproach(s, previous?.id);
    const after = findApproach(s, match.id);
    dropStaleClaims(s, t, before, opts.actual ?? after);
    s.approachPath.push(approachName(s, match));
    s.approachAt = t.at;
  }
  s.approach = { id: match.id, quality: match.quality };
  if (!opts.cover && !s.checklist.approach) return;
  // "When asked" only if they described it after hearing the request, not while it was on its way.
  if (!s.checklist.approach) {
    s.approachBy = s.approachAsked && heardAfter(t.heard, s.approachAskedAt) ? 'interviewer' : 'candidate';
  }
  if (!changed && s.checklist.approach) return;
  check(s, t, 'approach', { at: t.at, by: s.approachBy, detail: approachDetail(s) });
}

// ---- 3. Time & space complexity ----

function complexityState(s: State, at: number): CheckState | null {
  const { time, space } = s.claims;
  if (!time && !space) return null;
  const parts: string[] = [];
  if (time && space) {
    parts.push(`${prettyBigO(time.value)} time, ${prettyBigO(space.value)} space`);
    if (time.by === 'candidate' && space.by === 'candidate') parts.push('you said it');
    else if (time.by === 'interviewer' && space.by === 'interviewer') parts.push('when asked');
    else parts.push(`${time.by === 'interviewer' ? 'time' : 'space'} asked by the interviewer`);
  } else {
    const only = time ?? space;
    if (!only) return null;
    parts.push(`${prettyBigO(only.value)} ${time ? 'time' : 'space'}`);
    parts.push(only.by === 'candidate' ? 'you said it' : 'when asked');
    parts.push(`${time ? 'space' : 'time'} still missing`);
  }
  const prompted = time?.by === 'interviewer' || space?.by === 'interviewer';
  return { at, by: prompted ? 'interviewer' : 'candidate', detail: parts.join(' · ') };
}

function refreshComplexity(s: State, t: Turn): void {
  const state = complexityState(s, t.at);
  // With nothing stated any more, the old entry stays: they did discuss complexity at that point.
  if (state) check(s, t, 'complexity', state);
}

/** Records what the candidate just stated. Returns the dimensions whose value is new. */
export function recordClaims(s: State, t: Turn, stated: Record<Dim, string | null>): Dim[] {
  const fresh: Dim[] = [];
  for (const dim of DIMS) {
    const value = stated[dim];
    if (!value) continue;
    // Prompted when the interviewer had to ask for it (or question it) first, and they said it
    // after that. Something already said while the question was on its way was their own idea.
    const prompted = s.owed[dim] && heardAfter(t.heard, s.owedAt[dim]);
    s.owed[dim] = false;
    if (s.claims[dim]?.value === value) continue;
    // Otherwise the credit of the first statement stays, even if the value is refined later.
    s.claims[dim] = { value, by: prompted ? 'interviewer' : (s.claims[dim]?.by ?? 'candidate') };
    fresh.push(dim);
  }
  if (fresh.length > 0) refreshComplexity(s, t);
  return fresh;
}

// ---- 4. Edge cases covered ----

const EDGE_HOW: Record<EdgeHow, string> = {
  asked: 'you asked',
  raised: 'you raised it',
  coding: 'you raised it while coding',
  whenAsked: 'when asked',
  hiddenTest: 'caught by a hidden test',
};

/** '"abba": the left edge must never move backwards' → '"abba"'. */
export function edgeShortLabel(s: State, id: string): string | null {
  if (id.startsWith(NAMED)) return id.slice(NAMED.length) || null;
  const edge = s.problem.hidden.edgeCases.find((e) => e.id === id);
  if (!edge) return null;
  const short = edge.label.split(': ')[0]?.trim();
  return short || edge.label;
}

export function recordEdges(s: State, t: Turn, ids: readonly string[], how: EdgeHow): void {
  let added = false;
  for (const id of ids) {
    if (s.edges.some((e) => e.id === id) || edgeShortLabel(s, id) === null) continue;
    s.edges.push({ id, how });
    added = true;
  }
  if (!added) return;
  const unprompted = s.edges.some((e) => e.how === 'asked' || e.how === 'raised' || e.how === 'coding');
  check(s, t, 'edgeCases', {
    at: t.at,
    by: unprompted ? 'candidate' : 'interviewer',
    detail: s.edges.map((e) => `${edgeShortLabel(s, e.id)} · ${EDGE_HOW[e.how]}`).join(' · '),
  });
}

/** Wave 12, P7: an edge the candidate named that matches none of the problem's own (its id is this plus the words). */
const NAMED = 'named:';

/** Unusual inputs named in plain words (wave 12, P7). */
const UNUSUAL = /\b(?:empty|single|only one|just one|one (?:element|item|line|number|value|entry|bar)|no (?:elements?|items?|lines?|values?|input)|zero|negative|duplicates?|null|none|all (?:the )?(?:same|equal)|identical|very (?:large|long|big|small)|huge|overflow|already sorted|sorted|reversed?|two (?:elements|items|lines|values)|edge cases?|corner cases?|boundary)\b/i;

/** The unusual input the text names, as said ("empty", "duplicates"), or null. */
export function namedUnusualInput(text: string): string | null {
  const m = UNUSUAL.exec(text);
  if (!m) return null;
  return /\b(?:edge|corner) cases?\b|\bboundary\b/i.test(m[0]) ? 'edge cases' : m[0].toLowerCase();
}

/**
 * Wave 12, P7: the model labelled the turn an edge case (kind or `also` 'edgeCase', or edge ids) and
 * the candidate named an unusual input: the item is recorded. Known ids count as themselves; else the
 * words they used. `how` 'whenAsked' when it answers the interviewer's question about cases.
 */
export function recordModelEdges(s: State, t: Turn, ids: readonly string[], text: string, how: EdgeHow): void {
  const known = ids.filter((id) => edgeShortLabel(s, id) !== null);
  if (known.length > 0) {
    recordEdges(s, t, known, how);
    return;
  }
  const named = namedUnusualInput(text);
  if (named === null) return;
  // Said again in other words: covered once is enough.
  if (s.checklist.edgeCases !== undefined && s.edges.length > 0) return;
  recordEdges(s, t, [`${NAMED}${named}`], how);
}

export function uncoveredEdges(s: State): string[] {
  return s.problem.hidden.edgeCases.map((e) => e.id).filter((id) => !s.edges.some((e) => e.id === id));
}

// ---- 5. Traced or tested by hand ----

export function recordVerify(s: State, t: Turn, note: string, by: 'candidate' | 'interviewer'): void {
  s.verifiedSinceEdit = true;
  s.sizeAtVerify = s.codeSize;
  if (by === 'candidate') s.verifiedUnprompted = true;
  s.verifyNotes = [...s.verifyNotes.filter((n) => n !== note), note].slice(-3);
  check(s, t, 'verify', {
    at: t.at,
    by: s.verifiedUnprompted ? 'candidate' : 'interviewer',
    detail: s.verifyNotes.join(' · '),
  });
}

// ---- 6. Passes hidden tests ----

/** Called only for a result where every hidden test passed (too slow still counts as passing). */
export function recordHiddenTests(s: State, t: Turn, r: JudgeSummary): void {
  const v = `v${s.judge.version}`;
  let detail: string;
  if (r.tooSlow) detail = `${v}: correct, but too slow on a large input`;
  else if (s.judge.version === 1) detail = `${r.passed} / ${r.total} on the first try`;
  else detail = `${v}: ${r.passed} / ${r.total}`;
  // Passing only after the interviewer pointed at a failing input is not the candidate's own catch.
  check(s, t, 'hiddenTests', { at: t.at, by: s.judge.everFailed ? 'interviewer' : 'candidate', detail });
}

// ---- 7. Follow-up discussed ----

/** A short name for a follow-up, cut from its question: "the string came in as a stream…". */
export function followUpLabel(askText: string): string {
  const afterLeadIn = askText.includes(': ') ? askText.slice(askText.indexOf(': ') + 2) : askText;
  const text = afterLeadIn.trim().replace(/^what if\s+/i, '').replace(/[?.!]+$/, '');
  if (text.length <= 56) return text;
  const cut = text.slice(0, 56);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 28 ? cut.slice(0, lastSpace) : cut).replace(/[,;:]$/, '')}…`;
}

export function recordFollowUp(s: State, t: Turn): void {
  const index = s.followUps.current;
  const followUp = index === null ? undefined : s.problem.hidden.followUps[index];
  if (followUp) s.followUps.discussed.push(followUpLabel(followUp.ask));
  const names = s.followUps.discussed;
  check(s, t, 'followUp', {
    at: t.at,
    // Follow-ups are the interviewer's questions by nature.
    by: 'interviewer',
    detail: [...names, 'discussed, not coded'].join(' · '),
  });
}
