// v0.3: the outbox lines an interviewer decision makes (pure; split out of effects.ts).

import { DEFAULT_ROUTING } from '@/contracts';
import type { Decision, PendingAsk, UtteranceCategory } from '@/contracts';
import { cutOff } from '@/shared/cutOff';
import { GO_ON, GO_ON_SHORT } from './policy/talkLines';
import type { OutLine } from './outbox';
import { endingOf, wordsOf } from './turnText';
import type { Step } from './types';

/**
 * Quiet after the candidate's last voice before a reply to an explanation starts (wave 6, decision
 * 4): a 3 s breath in the middle of an explanation is not its end.
 */
export const EXPLAIN_QUIET_MS = 3500;
/**
 * The same once the explanation has gone on after a pause (wave 7, decision 3): this speaker takes
 * long breaths, and a 4 s one was talked over at 3.5 s. Wave 8, decision 6: also the wait after the
 * offer to explain, and after a pause of LONG_PAUSE_MS seen inside the explanation; after a join
 * the longest pause seen plus PAUSE_MARGIN_MS, from this up to EXPLAIN_MAX_QUIET_MS.
 */
export const EXPLAIN_JOINED_QUIET_MS = 5000;
export const LONG_PAUSE_MS = 2500;
export const PAUSE_MARGIN_MS = 1000;
/** The reply still starts well within 8 s of the end of the explanation. */
export const EXPLAIN_MAX_QUIET_MS = 6500;
/**
 * Quiet before the "Go on." for a cut-off turn: the assembler already waited the dangling time to
 * close the turn; the prompt comes 1.5 s after that, so a candidate who goes on after a 5 s breath
 * is not talked over (the replay's R 205), and it still comes well before the policy's safety net
 * answers the half sentence (5 s after the close).
 */
export const GO_ON_MARGIN_MS = 1500;
export const GO_ON_QUIET_MS = DEFAULT_ROUTING.floor.danglingMs + GO_ON_MARGIN_MS;
/** Questions answered with an explanation. */
const EXPLAIN_ASKS: ReadonlySet<PendingAsk> = new Set<PendingAsk>(['approach', 'walkthrough', 'optimize', 'followUp', 'selfAssess']);
/** Turns said to the interviewer: a direct question or request, replied to at once. */
const DIRECT: ReadonlySet<UtteranceCategory> = new Set<UtteranceCategory>([
  'question', 'codeQuestion', 'checkIdea', 'clarifyLast', 'willRun', 'done', 'stuck', 'repeat', 'slower', 'timeAsk', 'howToSay',
]);
/** Fewer words than this is a short answer ("bottom up", "yes, O of n"): it keeps the quick reply. */
const SHORT_ANSWER_WORDS = 6;

/**
 * The step is the reply to a spoken turn that explains: it answers an approach / walkthrough /
 * optimize / follow-up / self-assessment question, or states something with no question pending.
 * Typed turns, Ask, direct questions and short answers are answered at once.
 */
export function explains({ event, before }: Step): boolean {
  if (event.kind !== 'turn') return false;
  const turn = event.turn;
  if (turn.typed || turn.closedBy === 'ask' || DIRECT.has(turn.info.category)) return false;
  // Asked in words ("which way should I fill the table", "is that okay"): a direct question.
  if (endingOf(turn.text, { pending: false }) === 'addressed') return false;
  if (before.pending !== null && !EXPLAIN_ASKS.has(before.pending)) return false;
  return wordsOf(turn.text).length >= SHORT_ANSWER_WORDS;
}

/** The policy's "go on" lines: only these wait out a cut-off turn (a real reply does not). */
const GO_ON_LINES: ReadonlySet<string> = new Set<string>([...GO_ON, ...GO_ON_SHORT]);

/** The step's line is a "Go on." for a spoken turn that stopped mid-sentence. */
export function goOnForCutOff({ event, decision }: Step): boolean {
  if (event.kind !== 'turn' || event.turn.typed || decision.say === null) return false;
  return GO_ON_LINES.has(decision.say.trim()) && cutOff(event.turn.text);
}

/** How long the line waits for quiet, and whether it yields to the candidate going on. */
function timing(step: Step, danglingMs: number): Pick<OutLine, 'quietMs' | 'yields' | 'goOn'> {
  if (step.decision.unprompted === true) return {};
  // The live dangling wait (Remote Config may change it), not the default.
  if (goOnForCutOff(step)) return { quietMs: danglingMs + GO_ON_MARGIN_MS, yields: true, goOn: true };
  if (!explains(step)) return {};
  return { quietMs: explainQuietMs(step.origin), yields: true };
}

/** How long a reply to an explanation waits for quiet (wave 8, decision 6). */
export function explainQuietMs(origin: Step['origin']): number {
  const pauseMs = origin.pauseMs ?? 0;
  if (origin.joined === true) return Math.min(EXPLAIN_MAX_QUIET_MS, Math.max(EXPLAIN_JOINED_QUIET_MS, pauseMs + PAUSE_MARGIN_MS));
  return origin.afterOffer === true || pauseMs >= LONG_PAUSE_MS ? EXPLAIN_JOINED_QUIET_MS : EXPLAIN_QUIET_MS;
}

/** A bank line with nothing special about it (the opening cannot be cut off). */
export function plainLine(move: Decision['move'], text: string): OutLine {
  return {
    move, text, words: 'bank', source: 'bank', latencyMs: null, hintLevel: null, unprompted: false, localOnly: false,
    protect: move === 'opening',
  };
}

/**
 * The decision's own line: the brain's words or the bank line, never reworded. No line is marked
 * for the device voice here: on the v0.3 path (hybrid, and cloud mode) one voice reads the whole
 * interview, quotes of the candidate's code included.
 */
export function decisionLine(step: Step, text: string, danglingMs = DEFAULT_ROUTING.floor.danglingMs): OutLine {
  const { decision, event } = step;
  const words = decision.words ?? 'bank';
  const brain = event.kind === 'turn' && words === 'brain' ? event.brain : null;
  // Lead mode: a session moment's words come from the cloud interviewer model.
  const acted = event.kind === 'acted' && words === 'brain' && event.act !== null ? event : null;
  const source = brain ? (brain.engine === 'cloud' ? 'cloud' : 'on_device') : acted ? 'cloud' : 'bank';
  return {
    ...plainLine(decision.move, text),
    words: brain || acted ? 'brain' : 'bank',
    source,
    latencyMs: brain ? brain.latencyMs : acted ? acted.latencyMs : null,
    hintLevel: decision.move === 'hint' ? decision.hintLevel : null,
    unprompted: decision.unprompted === true,
    ...timing(step, danglingMs),
    // They typed: a voice in the room is not them taking the floor (wave 5, decision 5: typed text is answered).
    ...(event.kind === 'turn' && event.turn.typed ? { wordsOnly: true } : {}),
  };
}
