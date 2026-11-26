// Lead mode: the interviewer is the model. This policy understands nothing the candidate says: the
// model's decision (BrainTurn.act on a 'turn', or an 'acted' event) is executed as it is, and the
// policy only keeps the facts (checklist, hints, follow-ups, hidden tests, phase) and the fixed
// lines that are facts, not language (the opening, time, the wrap-up the End button asks for).
// Deterministic and synchronous like every Policy: the model calls happen in the session.

import { CHECK_ITEMS } from '@/contracts';
import type {
  ApproachMatch, CheckItem, Checklist, Decision, InterviewPhase, InterviewerAct, InterviewerMove, JudgeSummary,
  LeadActReason, PendingAsk, Policy, PolicyEvent, PolicyInit, PolicyView, TurnBrief,
} from '@/contracts';
import { doneNote, openingLine, timeWarningLine } from '../lines';
import { NEUTRAL_LINE, cleanReply } from './reply';

export const WRAP_UP_LINE = "Okay, let's stop here. How do you think it went?";
export const TIME_UP_LINE = "We're out of time, so let's stop here. How do you think it went?";
export const RUN_TESTS_LINE = 'Okay, let me run the hidden tests.';
export const GOODBYE_LINE = 'Thanks for your time. Goodbye!';

/** The fact line said when the model gave no words for a finished judge. */
export function judgeLine(result: JudgeSummary | null): string {
  if (!result) return 'The hidden tests could not run in this browser. Please try again in a moment.';
  if (result.allPassed) return `All ${result.total} hidden tests pass.`;
  return `${result.passed} of ${result.total} hidden tests pass.`;
}

/** The note the model gets with a session moment. */
export function actNote(reason: LeadActReason, quietSec = 0): string {
  return reason === 'judged'
    ? 'The hidden tests just finished (see the facts). Tell the candidate the result in your own words and go on as your rules say.'
    : `The candidate has been silent for ${quietSec} seconds and is not typing. Check in briefly, or stay silent ("") if they are clearly working.`;
}

function blank(): Decision {
  return {
    move: 'silent', words: 'bank', intent: null, say: null, rephrase: 'none', effects: [], checks: [], tag: null, note: null,
    askChip: false, hintLevel: null, followUp: null, replayRate: null,
  };
}

function line(move: InterviewerMove, say: string, words: 'bank' | 'brain' = 'bank'): Decision {
  return { ...blank(), move, say, words };
}

export function createLeadPolicy(init: PolicyInit): Policy {
  const { problem, config } = init;
  let phase: InterviewPhase = 'opening';
  let pending: PendingAsk | null = null;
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

  function wrapUp(say: string, words: 'bank' | 'brain' = 'bank'): Decision {
    phase = 'wrapUp';
    pending = 'selfAssess';
    return line('selfAssess', say, words);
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

  /** Executes the model's decision. `reason` 'turn': a candidate turn (never left in silence when addressed). */
  function execute(act: InterviewerAct | null, at: number, reason: 'turn' | LeadActReason): Decision {
    if (act === null) {
      if (reason === 'turn') return line('ack', NEUTRAL_LINE);
      if (reason === 'judged') return line('react', judgeLine(lastJudge?.summary ?? null));
      return blank();
    }
    const d = blank();
    record(act, at, d);
    const reply = cleanReply(act.reply, problem.hidden.referenceSolution);
    const say = (move: InterviewerMove, fixed: string | null = null): Decision => {
      const words = reply !== '' ? 'brain' : 'bank';
      const text = reply !== '' ? reply : fixed;
      return text ? { ...d, move, say: text, words } : d;
    };
    let out: Decision;
    switch (act.action) {
      case 'run_hidden_tests': {
        if (!judging && phase !== 'wrapUp' && phase !== 'ended') {
          judging = true;
          phase = 'afterDone';
          d.effects.push('judge');
          d.note = doneNote();
        }
        out = say('react', RUN_TESTS_LINE);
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
        const index = Number(/^f(\d+)$/i.exec(act.followUpId ?? '')?.[1] ?? 0) - 1;
        out = say('followUp');
        if (out.say !== null && problem.hidden.followUps[index]) {
          if (!followUpsAsked.includes(index)) followUpsAsked.push(index);
          phase = 'followUp';
          cover('followUp', at, problem.hidden.followUps[index]?.kind ?? 'follow-up', out);
        }
        break;
      }
      case 'wrap_up':
        phase = 'wrapUp';
        pending = 'selfAssess';
        out = say('selfAssess', "That's all I had. How do you think it went?");
        break;
      case 'end':
        ended = true;
        phase = 'ended';
        out = say('wrapUp', GOODBYE_LINE);
        out.effects = [...out.effects, 'finish'];
        break;
      default:
        out = say(reply !== '' ? 'react' : 'silent');
    }
    if (out.say === null && reason === 'turn' && act.addressed) return { ...out, move: 'ack', say: NEUTRAL_LINE, words: 'bank' };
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
        const selfAssessing = pending === 'selfAssess';
        if (selfAssessing) pending = null;
        const d = execute(event.brain?.act ?? null, event.at, 'turn');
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
    return {
      checklist: { ...checklist },
      phase, pending, hintLevel, approach,
      complexity: { ...complexity },
      edgeIdsCovered: [],
      followUpsAsked: [...followUpsAsked],
      verbalOnly: false,
      ended,
      lastJudge,
      floorOpen,
    };
  }

  function brief(request: Parameters<Policy['brief']>[0]): TurnBrief {
    // The session's turn path reads callBrain (ask the model) and, with mustReply and maySpeak both
    // false, lets a newer turn stop this one's call: the two are then read as one turn.
    return {
      callBrain: !ended, phase, strictness: init.style.strictness, secLeft: secLeft(request.at), pending: null, lastLine: null,
      answersPending: false, addressed: false, mustReply: false, maySpeak: false,
      covered: CHECK_ITEMS.filter((item) => checklist[item] !== undefined),
      missing: [], nextGoal: null, comesNext: '', hint: null, facts: [], fallback: { move: 'silent', say: null }, mandatory: false, failing: null,
    };
  }

  return { dispatch, view, brief };
}
