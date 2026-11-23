// What an "I'm done" is (SPEC 4.4, 4.10): a new submission that starts the hidden tests, more of
// the submission already in hand, or nothing to judge at all. The button and the sentence count
// the same, except that a sentence can arrive seconds after it was said, and that with no code
// written yet a sentence was misheard while the button gets an answer.

import { doneNote, noCodeYetLine } from '../lines';
import { advance } from './pipeline';
import { DONE_SETTLE_SEC, JUDGE_WAIT_SEC, SAME_TURN_SEC, heardAfter, markActivity, setPending } from './state';
import type { State } from './state';
import { effect, say } from './turn';
import type { Turn } from './turn';

/**
 * What an "I'm done" turned out to be: a new submission ('judge'), more of the one in hand
 * ('same': still being judged, already judged, or the rest of the sentence that submitted it), or
 * not a submission at all ('ignored': nothing to judge yet).
 */
export type DoneOutcome = 'judge' | 'same' | 'ignored';

/**
 * "I'm done. Yeah, done." or a second click: one submission, not two. A "done" belongs to the last
 * one when its result came back, nothing was edited since, and it was said in the same breath as
 * the first or before the interviewer's reaction to the result could be heard. After that, a new
 * "I'm done" judges again, edit or no edit: they heard what the tests found and still mean it.
 */
function partOfLastSubmission(s: State, t: Turn): boolean {
  const j = s.judge;
  if (j.results === 0 || j.judgedAt < j.doneAt || editedSinceDone(s)) return false;
  return sameBreath(s, t) || !heardAfter(t.heard, j.judgedAt);
}

/** The code changed after it was submitted (edits reported just after "I'm done" are part of it). */
function editedSinceDone(s: State): boolean {
  return s.lastEditAt > s.judge.doneAt + DONE_SETTLE_SEC;
}

/** Said within one turn of the "I'm done" that started the last judge. */
function sameBreath(s: State, t: Turn): boolean {
  return t.heard - s.judge.doneHeardAt < SAME_TURN_SEC;
}

/** "I'm done", spoken or the button. */
export function onDone(s: State, t: Turn, spoken: boolean): DoneOutcome {
  if (s.phase !== 'discussing' && s.phase !== 'coding' && s.phase !== 'afterDone') return 'ignored';
  if (!s.everEdited) {
    // Nothing written yet: the starter stub is not a submission. A spoken "done" was misheard; the
    // button gets an answer, so it never seems to do nothing.
    if (!spoken) say(s, t, 'ack', noCodeYetLine());
    return 'ignored';
  }
  const judging = s.judge.waitingSince !== null && t.at - s.judge.waitingSince < JUDGE_WAIT_SEC;
  if (judging) return 'same';
  if (s.phase === 'afterDone' && s.judge.result && !editedSinceDone(s)) {
    // Same code, already judged. "Yes, I'm done" in reply to the walkthrough request declines it:
    // go on to what the tests found, as an interviewer does when a candidate will not test further.
    // Only a reply declines: the tail of the sentence that submitted the code, or a second click,
    // came before the request could be heard.
    if (s.pending === 'walkthrough' && heardAfter(t.heard, s.pendingAt) && !sameBreath(s, t)) {
      setPending(s, null, t.at);
      advance(s, t, 'answer');
    }
    return 'same';
  }
  if (partOfLastSubmission(s, t)) return 'same';

  markActivity(s, t.at);
  effect(t, 'judge');
  t.out.note = doneNote();
  s.judge.phaseAtDone = s.phase === 'discussing' ? 'discussing' : 'coding';
  s.phase = 'afterDone';
  s.gate = null;
  setPending(s, null, t.at);
  s.judge.waitingSince = t.at;
  s.judge.doneAt = t.at;
  s.judge.doneHeardAt = t.heard;
  s.judge.result = null;
  s.judge.sizeAtDone = s.codeSize;
  // Whatever review was asked for belongs to the code as it was before.
  s.review = { wantedSince: null, requestedForVersion: 0, settled: false, value: null };
  return 'judge';
}
