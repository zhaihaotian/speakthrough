// The supervisor's brief for one turn (v0.3): what the brain is told before it writes a reply. Pure:
// layer 1 runs on a copy of the state to learn the fallback, so asking for a brief changes nothing.

import { CHECK_ITEMS } from '@/contracts';
import type {
  BrainVerdict, BriefRequest, CheckItem, CodeFacts, Decision, InterviewerMove, PendingAsk, TurnBrief, UtteranceInfo,
} from '@/contracts';
import { speakable } from '../lines';
import { left } from './state';
import type { State } from './state';
import { capComplexity } from './parking';
import { closesFollowUp, passedNow } from './flow';
import { comesNext } from './comesNext';
import { GOAL, goalForDecision, wrapGoal } from './goals';
import { grantHint } from './hints';
import { FOLLOW_UP_HINT_LEVEL } from './flowLines';
import { ensureReply, valueOf } from './talk';
import { syncClock } from './tick';
import { readTurn } from './turnReading';
import type { TurnReading } from './turnReading';
import { onTurnRules } from './turnRules';
import { newTurn } from './turn';
import type { Turn } from './turn';
import { has } from './utterance';
import { MAY_BE_ASKING, mightAsk } from './possibleQuestion';

/**
 * Moves whose meaning is fixed when a turn triggers them: the brain may only word them. Their facts
 * come from the judge (the failing input, the crash), the clock (time lines) or the state machine
 * (a follow-up, the self-assessment, the wrap-up). Wave 10: 'ackFollowUp' is no longer one: it is a
 * reaction to the candidate's answer, and a mandatory line is printed to the model as facts it must
 * include, so a hint request read as an answer would have been told to say "That's enough".
 */
const FIXED: readonly InterviewerMove[] = [
  'selfAssess', 'wrapUp', 'followUp', 'timeWarning', 'scopeCut', 'askFailingInput', 'pointAtBug',
];
/** Judge-pipeline questions: fixed when asked after "I'm done". */
const PIPELINE: readonly InterviewerMove[] = ['askComplexity', 'challengeComplexity', 'pushOptimize', 'askOtherCases', 'askWalkthrough'];

/** The fact sentence for a passing run of the code as it is now (wave 10, the lead's addition 2). */
export const RUN_PASSED_FACT = 'The last run passed every visible example; the code has not changed since.';

export function isMandatory(fallback: Decision, phaseBefore: string): boolean {
  if (FIXED.includes(fallback.move)) return true;
  if (fallback.effects.some((e) => e === 'pickFollowUp' || e === 'finish' || e === 'review')) return true;
  return phaseBefore === 'afterDone' && PIPELINE.includes(fallback.move);
}

/**
 * Layer 1 for the turn, including the reply-always floor. Mutates `s` (callers pass a copy for the brief).
 * `granted` (wave 12, P3): the model asked for a hint on this turn's earlier attempt; the decision
 * becomes the next rung (or the follow-up's hint). Returns false only when a granted hint had no rung left.
 */
export function runLayer1(
  s: State, t: Turn, turn: BriefRequest['turn'], read: TurnReading, facts: CodeFacts, value: string | null, granted = false,
): boolean {
  if (read.filler) return true;
  const phaseBefore = s.phase;
  onTurnRules(s, t, turn, read, facts, value);
  if (!read.holding && (read.addressed || read.answersPending || read.answersBrain || s.v3.owedReply)) {
    ensureReply(s, t, read.answersPending, read.effective, turn.text, read.answersBrain);
  }
  const hinted = granted ? grantHint(s, t) : true;
  capComplexity(s, t, phaseBefore);
  return hinted;
}

function lastTracebackLine(text: string): string {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';
}

/** Plain sentences of fact, exact values only. */
export function factSentences(s: State, facts: CodeFacts): string[] {
  const out: string[] = [];
  const judge = s.v3.lastJudge;
  if (judge) {
    const r = judge.summary;
    out.push(`Hidden tests: ${r.passed} of ${r.total} pass (code version ${judge.version}).`);
    const fail = r.shortestFail;
    if (r.error !== null) {
      out.push(`The code did not load: ${speakable(lastTracebackLine(r.error), 200) ?? 'an error'}.`);
    } else if (fail) {
      const crash = fail.crash;
      if (crash && crash.type === 'Timeout') {
        out.push(`On ${fail.input} (expected ${fail.expected}) the code does not finish (timeout).`);
      } else if (crash) {
        const where = crash.line === null ? 'the code' : `line ${crash.line}${crash.lineText ? ` \`${crash.lineText}\`` : ''}`;
        out.push(`On ${fail.input} (expected ${fail.expected}) ${where} raises ${crash.type}${crash.message ? `: ${crash.message}` : ''}.`);
      } else {
        out.push(`On ${fail.input} the code returns ${fail.got}; expected ${fail.expected}.`);
      }
    } else if (r.allPassed) {
      out.push(r.tooSlow ? 'Every hidden test passes, but the large input is far too slow.' : 'Every hidden test passes.');
    }
    if (facts.changedSinceJudge) out.push(`The code in the editor changed since version ${judge.version} was judged.`);
  }
  // Wave 10: the model must know the run passed when the candidate says "it runs".
  if (passedNow(s)) out.push(RUN_PASSED_FACT);
  for (const line of facts.lines) out.push(`Line ${line.line} of the editor now: \`${line.text.trim()}\`.`);
  for (const n of facts.missingLines) out.push(`The editor has ${facts.codeLines} lines; there is no line ${n}.`);
  if (facts.syntax?.ok === true) out.push('Python parses the code without a syntax error.');
  else if (facts.syntax?.ok === false) {
    const where = facts.syntax.line === null ? '' : ` at line ${facts.syntax.line}`;
    out.push(`Python stops${where}: ${facts.syntax.message ?? 'invalid syntax'}.`);
  }
  for (const line of s.v3.told.slice(-5)) out.push(`Already told the candidate: "${line}"`);
  // Wave 12, P4: the follow-up's key points, for judging the answer honestly (the model only).
  const good = followUpInTalk(s)?.goodAnswer?.trim();
  if (good) out.push(`Key points of a good answer (never read out): ${good}`);
  return out;
}

/** The follow-up being talked about: the open one, or (wave 12, P4) the one the model's own question keeps open. */
function followUpInTalk(s: State) {
  if (s.phase !== 'followUp') return undefined;
  const index = s.followUps.current ?? (s.v3.followUpQ != null ? s.followUps.asked.at(-1) ?? null : null);
  return index === null ? undefined : s.problem.hidden.followUps[index];
}

function nextGoal(s: State): string | null {
  if (s.pending === 'failingInput') {
    return 'Help them find why the failing input fails, with a question about what actually happens; never the fix.';
  }
  if (s.phase === 'discussing') {
    if (!s.checklist.approach && s.approach === null) return 'Ask how they would solve it, step by step.';
    if (s.claims.time === null || s.claims.space === null) return 'Ask for the time and space complexity.';
    return 'Let them start coding.';
  }
  if (s.phase === 'coding') return 'Let them code; answer what they ask.';
  if (s.phase === 'afterDone') return 'Go through what the hidden tests found.';
  if (s.phase === 'followUp') return 'Discuss the follow-up question.';
  if (s.phase === 'wrapUp') return wrapGoal(s);
  return null;
}

function neutral(s: State, strictness: TurnBrief['strictness']): TurnBrief {
  return {
    callBrain: false, phase: s.phase, strictness, secLeft: left(s, s.now), pending: null, lastLine: null,
    answersPending: false, addressed: false, mustReply: false, maySpeak: false, covered: [], missing: [],
    nextGoal: null, comesNext: comesNext(s), hint: null, facts: [], fallback: { move: 'silent', say: null }, mandatory: false, failing: null,
  };
}

export interface BriefResult {
  brief: TurnBrief;
  read: TurnReading | null;
  /** maySpeak is true only because the turn might be a question layer 1 did not read as one (wave 8c). */
  invitedOnly?: boolean;
}

/**
 * The brief for `request`, with the turn's info as given. Pure: `s` is not changed. With the brain's
 * `verdict` (the 'turn' event recomputes the brief), `answersPending` and `mustReply` take its
 * classification into account (`answers`), so the brief and the decision agree.
 */
export function computeBrief(
  s: State, request: BriefRequest, info: UtteranceInfo = request.turn.info, verdict: BrainVerdict | null = null,
  answers: (v: BrainVerdict, pending: PendingAsk | null) => boolean = (v) => v.answersPending,
  opts: { granted?: boolean } = {},
): BriefResult {
  const strictness = s.cfg.strict ? 'strict' : 'collaborative';
  if (!s.started || s.ended || !request?.turn) return { brief: neutral(s, strictness), read: null };
  const at = Number.isFinite(request.at) ? Math.max(request.at, s.now) : s.now;
  const heard = Number.isFinite(request.heardAt) ? Math.min(request.heardAt, at) : at;
  const read = readTurn(s, request.turn, info, heard);
  if (verdict !== null) read.brainCloses = closesFollowUp(verdict, request.turn.text);
  const copy = structuredClone(s);
  copy.now = at;
  syncClock(copy, at);
  const t = newTurn(at, heard);
  copy.handlingHeard = heard;
  const hinted = runLayer1(copy, t, request.turn, read, request.facts, valueOf(request.turn.text, null), opts.granted === true);

  const answersPending = read.answersPending && (verdict === null || answers(verdict, s.pending));
  // A hold is never owed a reply, in any phase, a question open or not (wave 10, the lead's addition 3).
  const mustReply = !read.filler && !read.holding && (read.addressed || answersPending || read.answersBrain || s.v3.owedReply);
  const statesIdea = read.effective === 'approach' || has(read.info, 'approach') || read.info.time !== null || read.info.space !== null;
  // Beyond the brief's definition (mustReply, or an idea stated while discussing): whenever layer 1
  // itself speaks (an encouragement, the go-ahead on "let me start coding"), the brain may word it.
  const layer1May = !read.filler && (mustReply || (s.phase === 'discussing' && statesIdea) || t.out.move !== 'silent');
  // Wave 8c: a turn that might be a question the rule missed ("are negative coin values allowed"
  // read as thinking) may be answered by the cloud, and the brief says why in one line.
  // Only a turn layer 1's own reading did not take as addressed: a verdict with a wrong kind on a
  // question layer 1 answers itself ("how many coins will it have") is still refused, as before.
  const ownAddressed = verdict === null ? read.addressed : readTurn(s, request.turn, request.turn.info, heard).addressed;
  const invited = !read.filler && !read.addressed && !ownAddressed && mightAsk(request.turn.text);
  const maySpeak = layer1May || invited;
  // Wave 10c: the goal says what layer 1 decided for this turn; the phase's goal only when nothing more specific.
  // Wave 12, P3: a granted hint with no rung left asks what they have tried.
  const goal = read.filler ? null
    : !hinted ? GOAL.tried
      : goalForDecision(t.out, s, copy, request.turn.text, read.effective) ?? nextGoal(copy);
  const covered = CHECK_ITEMS.filter((item: CheckItem) => copy.checklist[item] !== undefined);
  // The ladder ran for real on the copy: a hint is allowed exactly when layer 1 gives one now.
  // Wave 10b: the follow-up's own hint (no ladder rung) is the allowed hint too, as level 1: a
  // follow-up has its own one-hint allowance, separate from the problem's ladder.
  const followUpHint = t.out.move === 'hint' && t.out.hintLevel === null && copy.phase === 'followUp';
  const level = t.out.hintLevel ?? (followUpHint ? FOLLOW_UP_HINT_LEVEL : null);
  const hintNow = t.out.move === 'hint' && level !== null && t.out.say !== null ? { level, text: t.out.say } : null;
  const fail = s.v3.lastJudge?.summary.shortestFail;
  const pending: PendingAsk | null = s.pending;
  const brief: TurnBrief = {
    callBrain: !read.filler && !t.out.effects.includes('judge') && !t.out.effects.includes('finish'),
    phase: s.phase,
    strictness,
    secLeft: left(s, at),
    pending: pending === null ? null : {
      ask: pending,
      line: s.v3.pendingLine ?? s.lastSay ?? '',
      // Not played yet (or never reported): it was not heard any seconds ago.
      secAgo: s.v3.on && s.v3.pendingPlayedAt === null ? 0 : Math.max(0, at - (s.v3.pendingPlayedAt ?? s.pendingAt)),
    },
    lastLine: s.v3.lastSpokenLine ?? (s.v3.sawSpoken ? null : s.lastSay),
    answersPending,
    addressed: read.addressed,
    mustReply,
    maySpeak,
    covered,
    missing: CHECK_ITEMS.filter((item) => !covered.includes(item)),
    nextGoal: invited ? `${MAY_BE_ASKING}${goal === null ? '' : ` ${goal}`}` : goal,
    comesNext: comesNext(s),
    hint: hintNow ? { level: hintNow.level, rung: hintNow.text } : null,
    facts: factSentences(s, request.facts),
    fallback: { move: t.out.move, say: t.out.say },
    mandatory: !read.filler && isMandatory(t.out, s.phase),
    failing: pending === 'failingInput' && fail
      ? { input: s.judge.failInput ?? fail.input, expected: fail.expected, crashed: isCrash(fail) }
      : null,
  };
  return { brief, read, invitedOnly: invited && !layer1May };
}

/** A crash, or (old summaries without `crash`) the old wording for "it returned nothing". */
export function isCrash(fail: { got: string; crash?: unknown }): boolean {
  if (fail.crash) return true;
  if (fail.crash === null) return false;
  return fail.got === 'an error' || fail.got.startsWith('nothing') || fail.got === 'no result';
}
