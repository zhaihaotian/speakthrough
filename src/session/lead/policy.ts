// The interviewer is the model. This policy understands nothing the candidate says: the model's
// decision (the `act` of a 'turn' or an 'acted' event) is executed as it is, and the policy only
// keeps the facts (checklist, hints, follow-ups, hidden tests, phase) and the scripted moments
// (the opening, time warnings, time's up, the wrap-up the End button asks for). Every other spoken
// word is the model's: when it gave none where some were owed, the transcript says so and nothing
// is spoken. Deterministic and synchronous like every Policy: the model calls happen in the session.

import type {
  ApproachMatch, CheckItem, Checklist, Decision, InterviewPhase, InterviewerAct, InterviewerMove, LeadActReason,
  PendingAsk, Policy, PolicyEvent, PolicyInit, PolicyView,
} from '@/contracts';
import { doneNote, openingLine, timeWarningLine } from '../lines';
import { NO_ACT_NOTE, NO_REPLY_NOTE, cleanReply } from './reply';

export const WRAP_UP_LINE = "Okay, let's stop here. How do you think it went?";
export const TIME_UP_LINE = "We're out of time, so let's stop here. How do you think it went?";

/** The note the model gets with a session moment. */
export function actNote(reason: LeadActReason, quietSec = 0): string {
  return reason === 'judged'
    ? 'The hidden tests just finished (see the facts). Tell the candidate the result in your own words and go on as your rules say.'
    : `The candidate has been silent for ${quietSec} seconds and is not typing. Check in briefly, or stay silent ("") if they are clearly working.`;
}

function blank(): Decision {
  return { move: 'silent', words: 'bank', say: null, effects: [], checks: [], tag: null, note: null, hintLevel: null };
}

/** A scripted line (the opening, time, the wrap-up on End). */
function line(move: InterviewerMove, say: string): Decision {
  return { ...blank(), move, say };
}

/**
 * The note when no words came where some were owed: "press Ask" only for the reply to a candidate
 * turn, the one thing Ask can ask about again; a session moment gets the plain note.
 */
function failedNote(reason: 'turn' | LeadActReason): string {
  return reason === 'turn' ? NO_REPLY_NOTE : NO_ACT_NOTE;
}

export function createLeadPolicy(init: PolicyInit): Policy {
  const { problem, config } = init;
  let phase: InterviewPhase = 'opening';
  let pending: PendingAsk | null = null;
  /** The candidate line that answered the self-assessment question. */
  let selfAssessId: string | null = null;
  const checklist: Checklist = { hintsUsed: 0, stuckSec: 0 };
  let hintLevel = 0;
  let approach: ApproachMatch | null = null;
  const complexity: { time: string | null; space: string | null } = { time: null, space: null };
  const followUpsAsked: number[] = [];
  let lastJudge: PolicyView['lastJudge'] = null;
  let judging = false;
  let ended = false;
  let floorOpen = false;
  /** Last moment someone spoke, the floor changed or the code changed: silence counts from here. */
  let activeAt = 0;
  let checkedIn = false;
  let lastTurnAt = Number.NEGATIVE_INFINITY;
  const warned = new Set<number>();
  let timeUp = false;

  function secLeft(at: number): number | null {
    return config.totalSec === null ? null : Math.max(0, config.totalSec - at);
  }

  function wrapUp(say: string): Decision {
    phase = 'wrapUp';
    pending = 'selfAssess';
    return line('selfAssess', say);
  }

  function cover(item: CheckItem, at: number, detail: string, d: Decision): void {
    if (checklist[item]) return;
    const state = { at, by: 'candidate' as const, detail };
    checklist[item] = state;
    d.checks.push({ item, state });
  }

  /** The facts the model reports: checklist, approach, complexity. */
  function record(act: InterviewerAct, at: number, d: Decision): void {
    const known = problem.hidden.approaches.find((a) => a.id === act.approachId);
    if (known) approach = { id: known.id, quality: act.approachQuality };
    else if (act.approachQuality !== 'unclear' && act.covered.includes('approach')) approach = { id: null, quality: act.approachQuality };
    if (act.time) complexity.time = act.time;
    if (act.space) complexity.space = act.space;
    for (const item of act.covered) {
      const detail = item === 'complexity' && (complexity.time || complexity.space)
        ? `${complexity.time ?? '?'} time, ${complexity.space ?? '?'} space`
        : item === 'approach' && known ? `${known.name} · ${act.approachQuality}` : 'you covered it';
      cover(item, at, detail, d);
    }
    if (act.covered.length > 0) d.tag = act.covered.join(' · ');
    else d.tag = act.addressed ? 'to the interviewer' : 'thinking aloud';
  }

  /**
   * Executes the model's decision; null: the call and its retry failed. `reason` 'turn': a
   * candidate turn; `asked`: they closed it with Ask, so a reply is owed whatever the model says.
   */
  function execute(act: InterviewerAct | null, at: number, reason: 'turn' | LeadActReason, asked = false): Decision {
    // A silence check-in owes nothing to a candidate who said nothing.
    if (act === null) return reason === 'silence' ? blank() : { ...blank(), note: failedNote(reason) };
    const d = blank();
    record(act, at, d);
    const reply = cleanReply(act.reply, problem.hidden.referenceSolution);
    const say = (move: InterviewerMove): Decision => (reply !== '' ? { ...d, move, say: reply, words: 'brain' } : d);
    let out: Decision;
    switch (act.action) {
      case 'run_hidden_tests': {
        if (!judging && phase !== 'wrapUp' && phase !== 'ended') {
          judging = true;
          phase = 'afterDone';
          d.effects.push('judge');
          d.note = doneNote();
        }
        out = say('react');
        break;
      }
      case 'give_hint': {
        const level = Math.min(config.maxHintLevel, Math.max(1, act.hintLevel ?? hintLevel + 1));
        out = say('hint');
        if (out.say !== null) {
          hintLevel = Math.max(hintLevel, level);
          checklist.hintsUsed += 1;
          out.hintLevel = level;
        }
        break;
      }
      case 'ask_follow_up': {
        // The notes name them f1, f2, …; a bare "2" is the same follow-up.
        const index = Number(/^f?(\d+)$/i.exec(act.followUpId ?? '')?.[1] ?? 0) - 1;
        out = say('followUp');
        if (out.say !== null && problem.hidden.followUps[index]) {
          if (!followUpsAsked.includes(index)) followUpsAsked.push(index);
          phase = 'followUp';
          cover('followUp', at, problem.hidden.followUps[index]?.kind ?? 'follow-up', out);
        }
        break;
      }
      case 'wrap_up':
        out = say('selfAssess');
        // The wrap-up starts when the model asks for the self-assessment, not before.
        if (out.say !== null) {
          phase = 'wrapUp';
          pending = 'selfAssess';
        }
        break;
      case 'end':
        out = say('wrapUp');
        // The goodbye is the model's to say: without one the interview is not ended silently. The
        // failure shows (not after a silence check-in, which owed nothing), and the candidate can
        // still press End.
        if (out.say === null) {
          if (reason !== 'silence') out.note = failedNote(reason);
          break;
        }
        ended = true;
        phase = 'ended';
        out.effects = [...out.effects, 'finish'];
        break;
      default:
        out = say('react');
    }
    // Words were owed (an addressed turn, the hidden-test result) and none came, nor did anything
    // happen that the candidate can see (the hidden tests starting).
    const owed = reason === 'judged' || (reason === 'turn' && (act.addressed || asked));
    if (out.say === null && out.effects.length === 0 && owed) return { ...out, note: failedNote(reason) };
    if (reason === 'silence' && out.say !== null) out.unprompted = true;
    return out;
  }

  function onTick(at: number): Decision {
    if (ended || phase === 'opening') return blank();
    const left = secLeft(at);
    if (left !== null && phase !== 'wrapUp') {
      if (left <= 0 && !timeUp) {
        timeUp = true;
        return { ...wrapUp(TIME_UP_LINE), unprompted: true };
      }
      const due = config.warnAtSecLeft.filter((w) => left <= w && !warned.has(w));
      if (left > 0 && due.length > 0) {
        for (const w of due) warned.add(w);
        return { ...line('timeWarning', timeWarningLine(left)), unprompted: true };
      }
    }
    const quiet = at - activeAt;
    const working = phase === 'discussing' || phase === 'coding';
    if (working && !judging && !floorOpen && !checkedIn && quiet >= config.stuckAfterSec) {
      checkedIn = true;
      return { ...blank(), effects: ['act'], act: { reason: 'silence', note: actNote('silence', Math.round(quiet)) } };
    }
    return blank();
  }

  function dispatch(event: PolicyEvent): Decision {
    if (ended && event.kind !== 'spoken') return blank();
    switch (event.kind) {
      case 'start':
        phase = 'discussing';
        activeAt = event.at;
        return line('opening', openingLine(problem.spoken, config.totalSec));
      case 'turn': {
        lastTurnAt = event.at;
        activeAt = event.at;
        checkedIn = false;
        // The same turn again (Ask after no reply) is still the self-assessment it was.
        const selfAssessing = pending === 'selfAssess' || event.turn.id === selfAssessId;
        if (pending === 'selfAssess') {
          pending = null;
          selfAssessId = event.turn.id;
        }
        const d = execute(event.act, event.at, 'turn', event.turn.closedBy === 'ask');
        return selfAssessing ? { ...d, tag: 'self-assessment' } : d;
      }
      case 'acted':
        // A candidate turn was decided after this was asked: that turn's call saw the same facts.
        if (event.askedAt < lastTurnAt) return blank();
        return execute(event.act, event.at, event.reason);
      case 'doneButton':
        if (judging || phase === 'wrapUp') return blank();
        judging = true;
        phase = 'afterDone';
        return { ...blank(), effects: ['judge'], note: doneNote() };
      case 'judged': {
        judging = false;
        const d: Decision = { ...blank(), effects: ['act'], act: { reason: 'judged', note: actNote('judged') } };
        if (event.result) {
          lastJudge = { version: event.version, at: event.at, summary: event.result };
          if (event.result.allPassed) {
            cover('hiddenTests', event.at, `all ${event.result.total} pass`, d);
            d.effects.unshift('review');
          }
        }
        if (phase === 'afterDone') phase = 'coding';
        return d;
      }
      case 'endPressed':
        return phase === 'wrapUp' ? { ...blank(), effects: ['finish'] } : wrapUp(WRAP_UP_LINE);
      case 'tick':
        return onTick(event.at);
      case 'codeChanged':
        activeAt = Math.max(activeAt, event.at);
        checkedIn = false;
        if (phase === 'discussing') phase = 'coding';
        return blank();
      case 'floor':
        floorOpen = event.open;
        activeAt = Math.max(activeAt, event.at);
        return blank();
      case 'spoken':
        activeAt = Math.max(activeAt, event.at);
        return blank();
      default:
        return blank();
    }
  }

  function view(): PolicyView {
    return { checklist: { ...checklist }, phase, pending, hintLevel, approach, followUpsAsked: [...followUpsAsked], ended, lastJudge };
  }

  return { dispatch, view };
}
