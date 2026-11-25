// A small conversation driver for the wave-9 policy tests (the owner's spoken retest): ticks every
// second, every line played as soon as it is decided (0.35 s a word), runs, "I'm done", a passing
// judge, the review and the follow-up the controller picked. A `Cell` gives each turn's verdict.

import type { CandidateTurn, CodeFacts, CodeReview, Decision, JudgeSummary, PolicyEvent, TurnBrief, UtteranceCategory, UtteranceInfo } from '@/contracts';
import { CODE_V2 } from '../fixtures/evidenceCoinChange';
import { createPolicy } from '../policy';
import { evidenceFacts, evidenceInit } from './evidenceDriver';
import type { Cell } from './wave8-kit';

export const PASSED: JudgeSummary = { passed: 15, total: 15, allPassed: true, tooSlow: false, error: null, shortestFail: null };
export const REVIEW: CodeReview = {
  time: 'O(n*k)', space: 'O(n)', optimal: true, approachId: 'dp-bottom-up', quality: [], praise: "Nice, that's clean.",
};
export const DP_INFO = { approach: { id: 'dp-bottom-up', quality: 'optimal' } } as const;

export interface Said { at: number; move: string; say: string; words: string }

export interface Turn9 {
  text: string;
  cat: UtteranceCategory;
  info?: Partial<UtteranceInfo>;
  /** Seconds of quiet before the turn closes (default 2.5). */
  gap?: number;
  /** Seconds of quiet before the candidate starts (default 1.5 after the voice). */
  quiet?: number;
  cell?: Cell | null;
}

export function session9(defaultCell: Cell | null = null) {
  const p = createPolicy(evidenceInit());
  const lines: Said[] = [];
  const decisions: { at: number; kind: PolicyEvent['kind']; d: Decision }[] = [];
  const briefs: TurnBrief[] = [];
  const playing: { end: number; d: Decision }[] = [];
  let now = 0;
  let voiceFree = 0;
  let code: string | null = null;
  let judgedCode: string | null = null;
  let version = 0;
  const dispatch = (ev: PolicyEvent): Decision => {
    const d = p.dispatch(ev);
    decisions.push({ at: ev.at, kind: ev.kind, d });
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
  /** Ticks every whole second up to `to`. */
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

  const say = (s: Turn9): { d: Decision; brief: TurnBrief; close: number } => {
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
    const brief = p.brief(request);
    briefs.push(brief);
    const cell = s.cell === undefined ? defaultCell : s.cell;
    const d = dispatch({ kind: 'turn', ...request, brain: cell ? cell(brief) : null });
    dispatch({ kind: 'floor', at: close, open: false });
    now = close;
    return { d, brief, close };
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
  /** "I'm done" said, the judge passes 1 s later, the review 1 s after that. */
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
  /** The controller speaks follow-up `index` (after the lead-in played). */
  const askFollowUp = (index: number): void => {
    wait(Math.max(now, voiceFree) + 0.5);
    const ask = evidenceInit().problem.hidden.followUps[index]?.ask ?? '';
    const end = now + Math.max(1, ask.split(/\s+/).length * 0.35);
    lines.push({ at: now, move: 'followUp', say: ask, words: 'bank' });
    wait(Math.ceil(end));
    dispatch({ kind: 'followUpAsked', at: now, index });
  };
  return {
    p, lines, decisions, briefs, say, wait, setCode, run, submit, askFollowUp, dispatch,
    now: () => now, last: (): Said | undefined => lines.at(-1),
    /** Lines said after time `from`. */
    since: (from: number): Said[] => lines.filter((l) => l.at > from),
  };
}

export type Session9 = ReturnType<typeof session9>;

/** Plan, complexity, the code that passes, a passing run: ready for "I'm done". */
export function coded(cell: Cell | null = null): Session9 {
  const c = session9(cell);
  c.say({ text: 'I would use dynamic programming with a table of the fewest coins for each amount', cat: 'approach', info: DP_INFO });
  c.say({ text: 'the time is O of amount times coins and the space is O of amount', cat: 'complexity', info: { time: 'O(n*k)', space: 'O(n)' } });
  c.setCode(CODE_V2, c.now() + 5);
  return c;
}

/** Through "I'm done", the passing judge and the review to the first follow-up, asked and played. */
export function inFollowUp(cell: Cell | null = null, index = 0): Session9 {
  const c = coded(cell);
  c.run(true);
  c.submit();
  c.wait(c.now() + 3);
  // Whatever the pipeline still asks (the edge cases), answered once.
  for (let k = 0; k < 3 && c.p.view().phase === 'afterDone'; k += 1) {
    c.say({ text: 'if the amount is zero we return zero and if no coins fit we return minus one', cat: 'edgeCase', info: { edgeIds: ['zero-amount', 'impossible'] } });
    c.wait(c.now() + 6);
  }
  if (c.p.view().phase !== 'followUp') throw new Error(`not in a follow-up: ${c.p.view().phase} / ${c.last()?.say}`);
  c.askFollowUp(index);
  return c;
}
