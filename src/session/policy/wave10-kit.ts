// A conversation driver for the wave-10 policy tests (the model writes every reply). Like the wave-9
// driver (ticks every second, lines played as soon as decided, a passing judge and review), plus:
// - `hybrid`: every turn event carries `rulesMaySpeak: false`, as the session sends it in hybrid mode;
// - attempts: a turn whose decision is `unanswered` is dispatched again, same turn and id, with the
//   next verdict, as the session does (`routing.brain.attempts`), and the last answer is returned;
// - the policy's state after every dispatch (the engine's test hook), to prove what an unanswered
//   decision left unchanged.

import type {
  BrainTurn, CandidateTurn, CodeFacts, Decision, PolicyEvent, PolicyInit, TurnBrief, UtteranceCategory, UtteranceInfo,
} from '@/contracts';
import { CODE_V2 } from '../fixtures/evidenceCoinChange';
import { createEngine } from './engine';
import { evidenceFacts, evidenceInit } from './evidenceDriver';
import type { State } from './state';
import type { Cell } from './wave8-kit';
import { DP_INFO, PASSED, REVIEW } from './wave9-kit';

export interface Said { at: number; move: string; say: string; words: string }

export interface Turn10 {
  text: string;
  cat: UtteranceCategory;
  info?: Partial<UtteranceInfo>;
  gap?: number;
  quiet?: number;
  /** One verdict per attempt; the turn is dispatched again while the decision is unanswered. */
  cells?: (Cell | null)[];
  /** This turn's mode, instead of the session's. */
  hybrid?: boolean;
  /** Wave 12 (S1): the last of `cells` is dispatched with `finalAttempt: true`, as the session does. */
  final?: boolean;
}

export interface Attempt { d: Decision; before: State; after: State; brief: TurnBrief }

/** `init`: another problem or config than the evidence session's (coin change). */
export function session10(opts: { hybrid: boolean; cell?: Cell | null; init?: PolicyInit }) {
  let state: State | null = null;
  const init = opts.init ?? evidenceInit();
  const p = createEngine(init, { inspect: (s) => { state = structuredClone(s as State); } });
  const snapshot = (): State => structuredClone(state as unknown as State);
  const lines: Said[] = [];
  const decisions: { at: number; kind: PolicyEvent['kind']; d: Decision }[] = [];
  const playing: { end: number; d: Decision }[] = [];
  /** Unprompted lines held back while `holding` (as the outbox holds them until the floor is quiet). */
  const held: Decision[] = [];
  let holding = false;
  let now = 0;
  let voiceFree = 0;
  let code: string | null = null;
  let judgedCode: string | null = null;
  let version = 0;
  const dispatch = (ev: PolicyEvent): Decision => {
    const d = p.dispatch(ev);
    decisions.push({ at: ev.at, kind: ev.kind, d });
    if (holding && d.unprompted === true && d.say !== null) {
      held.push(d);
      return d;
    }
    if (d.say !== null && d.move !== 'silent') {
      const start = Math.max(ev.at, voiceFree);
      const end = start + Math.max(1, d.say.split(/\s+/).length * 0.35);
      voiceFree = end;
      lines.push({ at: start, move: d.move, say: d.say, words: d.words ?? 'bank' });
      playing.push({ end, d });
    }
    return d;
  };
  const due = (at: number): void => {
    while (playing[0] && playing[0].end <= at) {
      const next = playing.shift() as { end: number; d: Decision };
      dispatch({ kind: 'spoken', at: next.end, move: next.d.move, line: next.d.say ?? '', outcome: 'played' });
    }
  };
  const wait = (to: number): void => {
    for (let at = Math.floor(now) + 1; at <= to; at += 1) {
      due(at);
      dispatch({ kind: 'tick', at });
    }
    due(to);
    now = Math.max(now, to);
  };
  const facts = (): CodeFacts => evidenceFacts(code, judgedCode);
  dispatch({ kind: 'start', at: 0 });

  const say = (s: Turn10): { d: Decision; brief: TurnBrief; close: number; attempts: Attempt[] } => {
    const at = Math.max(now, voiceFree) + (s.quiet ?? 1.5);
    wait(at);
    dispatch({ kind: 'floor', at, open: true });
    const end = at + Math.max(1, s.text.split(/\s+/).length * 0.4);
    const close = end + (s.gap ?? 2.5);
    const turn: CandidateTurn = {
      id: `t${decisions.length}`, text: s.text, draft: s.text, typed: false, lang: 'en', closedBy: 'silence', startedAt: at,
      info: { text: s.text, category: s.cat, also: [], approach: null, time: null, space: null, edgeIds: [], ...s.info },
    };
    const request = { at: close, heardAt: end, turn, facts: facts() };
    const cells = s.cells ?? [opts.cell ?? null];
    const attempts: Attempt[] = [];
    let brief = p.brief(request);
    for (const [k, cell] of cells.entries()) {
      brief = p.brief(request);
      const before = snapshot();
      const brain: BrainTurn | null = cell ? cell(brief) : null;
      const final = s.final === true && k === cells.length - 1 ? { finalAttempt: true } : {};
      const d = dispatch({ kind: 'turn', ...request, brain, ...((s.hybrid ?? opts.hybrid) ? { rulesMaySpeak: false } : {}), ...final });
      attempts.push({ d, before, after: snapshot(), brief });
      if (d.unanswered !== true) break;
    }
    dispatch({ kind: 'floor', at: close, open: false });
    now = close;
    const last = attempts[attempts.length - 1] as Attempt;
    return { d: last.d, brief, close, attempts };
  };
  const setCode = (next: string, at = Math.max(now, voiceFree) + 1): Decision => {
    wait(at);
    code = next;
    return dispatch({ kind: 'codeChanged', at, lines: next.split('\n').length, chars: next.length });
  };
  const run = (ok: boolean, at = Math.max(now, voiceFree) + 1): Decision => {
    wait(at);
    return dispatch({ kind: 'run', at, ok });
  };
  /** "I'm done" (layer 1 hands it to the judge), the judge passes 1 s later, the review 1 s after that. */
  const submit = (): Decision[] => {
    const done = say({ text: "I think I'm done", cat: 'done', gap: 1.2 });
    const out: Decision[] = [done.d];
    if (!done.d.effects.includes('judge')) return out;
    version += 1;
    judgedCode = code;
    wait(now + 1);
    out.push(dispatch({ kind: 'judged', at: now, version, result: PASSED }));
    wait(now + 1);
    out.push(dispatch({ kind: 'reviewed', at: now, version, review: REVIEW }));
    return out;
  };
  /** The session drops a decided line that has not finished playing (a turn closed before it played). */
  const drop = (move: string): Decision | null => {
    const k = playing.findIndex((x) => x.d.move === move);
    const gone = k >= 0 ? playing.splice(k, 1)[0] : undefined;
    if (!gone) return null;
    voiceFree = playing.reduce((end, x) => Math.max(end, x.end), now);
    return dispatch({ kind: 'spoken', at: now, move: gone.d.move, line: gone.d.say ?? '', outcome: 'dropped' });
  };
  const askFollowUp = (index: number): void => {
    wait(Math.max(now, voiceFree) + 0.5);
    const ask = init.problem.hidden.followUps[index]?.ask ?? '';
    const end = now + Math.max(1, ask.split(/\s+/).length * 0.35);
    lines.push({ at: now, move: 'followUp', say: ask, words: 'bank' });
    wait(Math.ceil(end));
    dispatch({ kind: 'followUpAsked', at: now, index });
  };
  return {
    p, lines, decisions, say, wait, setCode, run, submit, askFollowUp, drop, dispatch, state: snapshot, held,
    /** From now on unprompted lines wait (never played) until this is switched off. */
    holdUnprompted: (on: boolean): void => { holding = on; },
    now: () => now, last: (): Said | undefined => lines.at(-1),
    since: (from: number): Said[] => lines.filter((l) => l.at > from),
  };
}

export type Session10 = ReturnType<typeof session10>;

/** Plan, complexity and the passing code, in the mode given; every turn answered by `cell`. */
export function coded10(hybrid: boolean, cell: Cell | null = null): Session10 {
  const c = session10({ hybrid, cell });
  c.say({ text: 'I would use dynamic programming with a table of the fewest coins for each amount', cat: 'approach', info: DP_INFO });
  c.say({ text: 'the time is O of amount times coins and the space is O of amount', cat: 'complexity', info: { time: 'O(n*k)', space: 'O(n)' } });
  c.setCode(CODE_V2, c.now() + 5);
  return c;
}

/** Through "I'm done", the passing judge and the review to the first follow-up, asked and played. */
export function inFollowUp10(hybrid: boolean, cell: Cell | null = null, index = 0): Session10 {
  const c = coded10(hybrid, cell);
  c.run(true);
  c.submit();
  c.wait(c.now() + 3);
  for (let k = 0; k < 3 && c.p.view().phase === 'afterDone'; k += 1) {
    c.say({ text: 'if the amount is zero we return zero and if no coins fit we return minus one', cat: 'edgeCase', info: { edgeIds: ['zero-amount', 'impossible'] } });
    c.wait(c.now() + 6);
  }
  if (c.p.view().phase !== 'followUp') throw new Error(`not in a follow-up: ${c.p.view().phase} / ${c.last()?.say}`);
  c.askFollowUp(index);
  return c;
}
