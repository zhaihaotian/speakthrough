// Wave 9 (the owner's spoken retest): questions about the flow of the interview get their own
// layer-1 lines (decision 3), the follow-up listens before it closes (decision 4), and a run that
// passes is noticed (decision 5).

import { FILLER_WORDS } from '@/contracts';
import type { BrainVerdict, UtteranceCategory, UtteranceInfo } from '@/contracts';
import { bareYes, dontKnow, holdsFloor, questionSentence, sameLine, wordCount, words } from './cues';
import { FOLLOW_UP_CHECK_IN, NOT_YET, PASS_NOTICED, WORKS_SHORT, followUpHintLine } from './flowLines';
import { quietFor } from './state';
import type { State } from './state';
import { say, spoke } from './turn';
import type { Turn } from './turn';
import { advance } from './pipeline';
import { afterFollowUp, answerFollowUp, leaveFollowUp } from './wrap';

/** Decision 4: a hold on the follow-up gets this much quiet before the one check-in. */
export const FOLLOW_UP_HOLD_SEC = 45;
/** Decision 4: an answer to a follow-up has at least this many words that are not filler. */
export const FOLLOW_UP_ANSWER_WORDS = 8;
/** Decision 5: quiet after a passing run before the interviewer points it out. */
export const PASS_QUIET_SEC = 8;

const plain = (text: string): string => text.trim().replace(/[‘’]/g, "'");
const END = String.raw`\s*[?.!]*\s*$`;

// "Do you have another problem", "what's next", "what now", "are we done", "is that all",
// "anything else", "should I move on": about the interview, never about the problem's rules.
const FLOW = [
  /\b(?:do|did|have|got) you (?:have |got )?(?:another|a second|a next|one more|any other|any more|more) (?:problems?|questions?|ones?|exercises?)\b/i,
  new RegExp(String.raw`\bwhat(?:'s| is| comes)? next${END}`, 'i'),
  /\bwhat (?:do we|should we|do i|should i) do next\b/i,
  new RegExp(String.raw`\bwhat now${END}`, 'i'),
  new RegExp(String.raw`\bare we (?:done|finished)(?: (?:here|now|for today|with (?:this|the) (?:problem|one|question)))?${END}`, 'i'),
  new RegExp(String.raw`\bis that all${END}`, 'i'),
  new RegExp(String.raw`\b(?:is there )?anything else${END}`, 'i'),
  /\b(?:have|got) anything else\b/i,
  /\b(?:should|can|shall|do) (?:i|we) move on\b/i,
  // Wave 10 (review B2): more wordings of the same questions.
  /\bis there (?:another|a next|one more|any other|a second) (?:problems?|questions?|ones?)\b/i,
  new RegExp(String.raw`\bam i (?:done|finished)${END}`, 'i'),
  new RegExp(String.raw`\bis that it${END}`, 'i'),
  /\bwhat (?:should|do) (?:i|we) do now\b/i,
  /\b(?:go|move) (?:on )?to the next (?:one|problem|question)\b/i,
  new RegExp(String.raw`\b(?:the )?next (?:step|problem|question)(?: (?:then|now|here|please))?${END}`, 'i'),
  // Second replay of wave 12: "Are we done now?" in a follow-up went to the clarifier.
  new RegExp(String.raw`\b(?:did|have) we (?:(?:already|just) )?(?:finish|finished|end|ended|complete|completed|wrap up|wrapped up)(?: (?:it|everything|the interview|already|now|for today))?${END}`, 'i'),
  new RegExp(String.raw`\bare we (?:all )?(?:done|finished|through)(?: (?:here|now|for today|already))?${END}`, 'i'),
  new RegExp(String.raw`\bis (?:it|this|that|the interview) (?:over|done|finished)(?: (?:now|already))?${END}`, 'i'),
  /\bwas that the last (?:one|question)\b/i,
];

/** "Do I need to handle anything else?": a question about the problem, not the flow (review M2). */
const ABOUT_PROBLEM = /\b(?:handle|check|consider|cover|need|test|return|support)\b.*\banything else\b/i;

/** A short question about the flow of the interview (decision 3). */
export function flowQuestion(text: string): boolean {
  const p = plain(text);
  return wordCount(p) <= 14 && FLOW.some((re) => re.test(p)) && !ABOUT_PROBLEM.test(p);
}

const WORKS = /\b(?:it|this|that|the code|my code)(?: all)? (?:works|is working|runs correctly|runs fine|runs right|works correctly|works fine)\b|\bthat should be it\b|\bi think that'?s it\b/i;

/** The last sentence of the text (split at . ? !). */
function lastSentence(text: string): string {
  const parts = text.split(/[.?!]+/).map((x) => x.trim()).filter((x) => x !== '');
  return parts[parts.length - 1] ?? '';
}

/**
 * "It works", "it runs correctly", "that should be it", "I think that's it" at the end of a turn
 * (decision 5). A turn that says done or finished is a submission, and a question is not a claim.
 */
export function claimsItWorks(text: string): boolean {
  const p = plain(text);
  if (/\b(?:done|finished|submit)\b/i.test(p) || /\?\s*$/.test(p)) return false;
  const last = lastSentence(p);
  return wordCount(last) <= 12 && WORKS.test(last) && !/\b(?:not|doesn't|isn't|if|whether)\b/i.test(last);
}

/**
 * "…So, let me think about it.": the turn ends in a hold (decision 4), with or without the
 * recogniser's punctuation: its last few words alone are a hold.
 */
export function endsInHold(text: string): boolean {
  const last = lastSentence(plain(text)).split(/\s+/).filter((w) => w !== '');
  for (let k = last.length - 1; k >= Math.max(0, last.length - 10); k -= 1) {
    if (holdsFloor(last.slice(k).join(' '))) return true;
  }
  return false;
}

const HINT_NOUN = String.raw`(?:hints?|clues?|pointers?|nudge)`;
/** "No hint", "I don't need a hint", "not a hint": the negation is local to the noun (review B1). */
const NO_HINT = new RegExp(String.raw`\b(?:no|not|don't|do not|without)\s+(?:(?:need|want)\s+)?(?:(?:a|any)\s+)?${HINT_NOUN}\b`, 'i');

/**
 * "Give me a hint", "I don't know, can you give me a hint?", "any pointers?", "could you help me a
 * bit": a request for a hint, anywhere in the turn (review B1: no word cap, a local negation).
 */
export function asksHint(text: string): boolean {
  const p = plain(text);
  if (NO_HINT.test(p)) return false;
  return new RegExp(String.raw`\b${HINT_NOUN}\b`, 'i').test(p) || /\b(?:can|could|would) you help me\b/i.test(p);
}

/** Spoken fillers beyond the recogniser's own: they carry no content either. */
const SPOKEN_FILLER: ReadonlySet<string> = new Set([...FILLER_WORDS, 'okay', 'ok', 'so', 'like', 'yeah', 'well', 'right', 'alright']);

/** Words that are not filler. */
export function contentWords(text: string): number {
  return words(text).filter((w) => !SPOKEN_FILLER.has(w)).length;
}

// ---- Decision 3: flow questions ----

/**
 * The layer-1 reply to a flow question. Before the code is submitted: "Not yet …". In the follow-up
 * with a question open: that question again. After a follow-up: the next one, or the
 * self-assessment. After "I'm done" with a question open: that question again. False when the turn
 * goes on as before (the wrap-up).
 */
export function flowReply(s: State, t: Turn): boolean {
  if (s.phase === 'discussing' || s.phase === 'coding') {
    // Review M3: after a passing run the line that says so, never "Not yet" and then that line.
    const seq = s.v3.codeSeq ?? 0;
    const pass = passedNow(s) && s.v3.passSaidSeq !== seq;
    if (pass) s.v3.passSaidSeq = seq;
    say(s, t, 'ack', pass ? PASS_NOTICED : NOT_YET, 'none');
    return true;
  }
  if (s.phase === 'followUp') {
    const index = s.followUps.current;
    const open = s.pending === 'followUp' && index !== null ? s.problem.hidden.followUps[index] : undefined;
    if (open) {
      say(s, t, 'rephraseLast', open.ask, 'none');
      return true;
    }
    if (s.followUps.awaitingAsk) return false;
    afterFollowUp(s, t);
    return true;
  }
  if (s.phase === 'afterDone' && s.pending !== null) {
    const line = s.v3.pendingLine ?? s.lastSay;
    const asked = line === null ? null : questionSentence(line);
    if (asked === null) return false;
    say(s, t, 'rephraseLast', asked, 'none');
    return true;
  }
  // Second replay: after "I'm done" with nothing open, the next step of the pipeline (a follow-up or
  // the wrap-up) is the answer, when it can be taken now.
  if (s.phase === 'afterDone' && s.judge.waitingSince === null) {
    advance(s, t, 'answer');
    return spoke(t);
  }
  return false;
}

// ---- Decision 4: the follow-up listens ----

/** Kinds of turn that never answer the open follow-up, whatever else the verdict says (wave 10, decision 5). */
const NEVER_CLOSE: readonly UtteranceCategory[] = ['stuck', 'question', 'clarifyLast', 'thinking'];

/**
 * Wave 10, decision 5 (review B1, M4): the model's reading closes the open follow-up only when it
 * says the turn answers it, the turn has content, and it is not a hold, a hint request, a question,
 * "what do you mean" or "I'm stuck".
 */
export function closesFollowUp(v: Pick<BrainVerdict, 'answersPending' | 'kind'>, text: string): boolean {
  if (!v.answersPending || NEVER_CLOSE.includes(v.kind)) return false;
  return contentWords(text) > 0 && !asksHint(text) && !endsInHold(text) && !holdsFloor(plain(text));
}

/** A hold on the open follow-up: no line, and the wait for the answer starts again from here. */
export function noteHold(s: State, t: Turn): void {
  const index = s.followUps.current;
  if (s.phase === 'followUp' && s.pending === 'followUp' && index !== null) s.v3.followUpHeld = { index, at: t.heard };
}

function followUpHint(s: State, t: Turn): void {
  const index = s.followUps.current;
  // One hint per follow-up: a second request leaves it, as "I don't know" does.
  if (index === null || s.v3.followUpHinted === index) {
    leaveFollowUp(s, t);
    return;
  }
  s.v3.followUpHinted = index;
  say(s, t, 'hint', followUpHintLine(s.problem.hidden.followUps[index]), 'none');
}

/** A hint request on the open follow-up, whatever it was taken as (a question too): a hint. */
export function hintOnFollowUp(s: State, t: Turn, text: string): boolean {
  if (s.phase !== 'followUp' || s.pending !== 'followUp' || !asksHint(text)) return false;
  followUpHint(s, t);
  return true;
}

/**
 * A turn on the open follow-up (v0.3). Only an answer with content closes it: eight words or more
 * that are not filler. "I don't know" leaves it; a hint request, "I'm stuck" or a yes to the
 * check-in gets a hint; anything shorter waits for more (reply-always gives a go-on when owed).
 */
export function followUpTurn(s: State, t: Turn, info: UtteranceInfo, effective: UtteranceCategory, brainCloses?: boolean): void {
  const text = info.text;
  if (dontKnow(text) && !asksHint(text)) {
    leaveFollowUp(s, t);
    return;
  }
  const content = contentWords(text);
  const stuck = effective === 'stuck' || (info.also.includes('stuck') && content < FOLLOW_UP_ANSWER_WORDS);
  if (asksHint(text) || stuck || (s.lastSay === FOLLOW_UP_CHECK_IN && bareYes(text))) {
    followUpHint(s, t);
    return;
  }
  // Read with the model's verdict, its reading decides (wave 10, decision 5).
  if (content >= FOLLOW_UP_ANSWER_WORDS && brainCloses !== false) {
    t.out.tag = 'follow-up';
    answerFollowUp(s, t);
    return;
  }
  if (effective === 'thinking' || effective === 'smallTalk') s.followUps.talked += wordCount(text);
}

/**
 * The open follow-up on a tick (v0.3). Silence never closes it with the acknowledgement: after a
 * hold, 45 s of quiet get one check-in; a follow-up nobody takes up is left after twice the stuck time.
 */
export function followUpTickV3(s: State, t: Turn): void {
  if (s.pending !== 'followUp') return;
  const index = s.followUps.current;
  const quiet = quietFor(s, t.at);
  const held = s.v3.followUpHeld;
  const fresh = index !== null && s.v3.followUpCheckedIn !== index && s.v3.followUpHinted !== index;
  if (fresh && held?.index === index && quiet >= FOLLOW_UP_HOLD_SEC && t.at - held.at >= FOLLOW_UP_HOLD_SEC) {
    s.v3.followUpCheckedIn = index;
    say(s, t, 'checkIn', FOLLOW_UP_CHECK_IN, 'none');
    return;
  }
  if (quiet >= 2 * s.cfg.stuckAfterSec) leaveFollowUp(s, t);
}

// ---- Decision 5: a run that passes ----

export function noteCodeVersion(s: State): void {
  s.v3.codeSeq = (s.v3.codeSeq ?? 0) + 1;
}

const working = (s: State): boolean => s.phase === 'coding' || s.phase === 'discussing';

/** A run of the examples: the first one that passes for this code is remembered. */
export function noteRun(s: State, at: number, ok: boolean): void {
  const seq = s.v3.codeSeq ?? 0;
  if (!ok || !working(s) || s.v3.runPass?.seq === seq) return;
  s.v3.runPass = { seq, at };
}

/** This code passed a run of the examples (the first passing run since its last change). */
export function passedNow(s: State): boolean {
  return s.v3.runPass != null && s.v3.runPass.seq === (s.v3.codeSeq ?? 0);
}

/**
 * A passing run and 8 s of quiet with no "I'm done": the interviewer points it out, once per code
 * version, never while the candidate speaks (the floor rule) and never after "I'm done".
 */
export function passTick(s: State, t: Turn): boolean {
  if (!s.v3.on || s.v3.floorOpen || !working(s) || !passedNow(s) || s.judge.waitingSince !== null) return false;
  const seq = s.v3.codeSeq ?? 0;
  const at = s.v3.runPass?.at ?? t.at;
  if (s.v3.passSaidSeq === seq || t.at - at < PASS_QUIET_SEC || quietFor(s, t.at) < PASS_QUIET_SEC) return false;
  // Wave 10, review M3: not over an open question, and not after any line said since that run.
  if (s.pending !== null || s.lastLineAt > at) return false;
  s.v3.passSaidSeq = seq;
  // Said last already (an earlier version passed, nothing since): once is enough.
  const last = s.v3.lastSpokenLine ?? s.lastSay;
  if (last !== null && sameLine(last, PASS_NOTICED)) return false;
  say(s, t, 'ack', PASS_NOTICED, 'none');
  return true;
}

/** "It works" while coding with code in the editor: say how to submit it. False when it does not apply. */
export function worksReply(s: State, t: Turn): boolean {
  if (!working(s) || !s.codedSubstantially || s.judge.waitingSince !== null) return false;
  const seq = s.v3.codeSeq ?? 0;
  if (passedNow(s) && s.v3.passSaidSeq !== seq) {
    s.v3.passSaidSeq = seq;
    say(s, t, 'ack', PASS_NOTICED, 'none');
    return true;
  }
  say(s, t, 'ack', WORKS_SHORT, 'none');
  return true;
}
