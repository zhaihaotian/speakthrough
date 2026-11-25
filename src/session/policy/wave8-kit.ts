// Helpers for the wave-8 policy tests: the lead's verdict matrix (cells), a trace of every decision
// with the view after it, and a small conversation driver for the verifier's scripts (scenario f,
// f3-coding, the hint answer, the hold after an answer) at the policy level: ticks every second,
// every line played as soon as it is decided, at 0.35 s a word, the judge answering 1 s later.

import type {
  BrainTurn, CandidateTurn, CodeFacts, Decision, Policy, PolicyEvent, PolicyView, TurnBrief, UtteranceCategory,
  UtteranceInfo,
} from '@/contracts';
import { CODE_V1, SUMMARY_V1 } from '../fixtures/evidenceCoinChange';
import { createPolicy } from '../policy';
import { evidenceFacts, evidenceInit } from './evidenceDriver';
import { replying, silent } from './wave7-kit';

export const LONG_60 = Array.from({ length: 60 }, (_, n) => (n % 12 === 11 ? 'word.' : 'word')).join(' ');

/** A cell of the lead's matrix: the verdict for a turn, given the brief the controller sent. */
export type Cell = (brief: TurnBrief) => BrainTurn | null;

/** The silent and refused cells (wave 7 integration): each must decide exactly as no brain at all. */
export const REFUSED: readonly [string, Cell][] = [
  ...(['startCoding', 'thinking', 'answer', 'approach'] as const).map((kind) => [`silent ${kind}`, () => silent(kind)] as [string, Cell]),
  ['reply, say null', () => replying(null, { intent: 'ack' })],
  ['reply, the previous line', (b) => replying(b.lastLine, { intent: 'ack' })],
  ['reply, 60 words', () => replying(LONG_60, { intent: 'ack' })],
];

export const GOOD_WORDS = 'Okay, tell me a bit more about that.';
/** Acceptable words with a wrong kind: they are used (the guard of decision 1). */
export const WRONG_KIND: readonly [string, Cell][] = (['startCoding', 'thinking'] as const)
  .map((kind) => [`good words, kind ${kind}`, () => replying(GOOD_WORDS, { kind, intent: 'ack' })] as [string, Cell]);

export interface Row {
  at: number;
  kind: PolicyEvent['kind'];
  decision: Decision;
  view: Pick<PolicyView, 'pending' | 'phase' | 'checklist'>;
}

export function row(at: number, kind: PolicyEvent['kind'], decision: Decision, view: PolicyView): Row {
  return { at, kind, decision, view: { pending: view.pending, phase: view.phase, checklist: view.checklist } };
}

export interface Line { at: number; end: number; move: string; say: string; words: string }

export interface Say {
  text: string;
  cat: UtteranceCategory;
  info?: Partial<UtteranceInfo>;
  /** Seconds of quiet before the turn closes (1.2 for a question, 2.5 for the rest). */
  gap?: number;
  typed?: boolean;
  facts?: CodeFacts;
  /** When the candidate starts (default: after `quiet` seconds of quiet, the voice included). */
  at?: number;
  /** The candidate talks before the last decided line started: it is dropped (ordering rule 4). */
  dropLast?: boolean;
}

/** A fresh session on the evidence problem, the opening played; `cell` gives every turn's verdict. */
export function converse(cell: Cell | null) {
  const p: Policy = createPolicy(evidenceInit());
  const rows: Row[] = [];
  const lines: Line[] = [];
  const playing: { end: number; d: Decision }[] = [];
  const judges: number[] = [];
  /** Every turn with layer 1's own brief for it (no verdict) and the decision. */
  const turns: { at: number; text: string; owed: boolean; d: Decision }[] = [];
  let now = 0;
  let voiceFree = 0;
  let code: string | null = null;
  let judged: string | null = null;
  const dispatch = (ev: PolicyEvent): Decision => {
    const d = p.dispatch(ev);
    rows.push(row(ev.at, ev.kind, d, p.view()));
    if (d.say !== null && d.move !== 'silent') {
      const start = Math.max(ev.at, voiceFree);
      const end = start + Math.max(1, d.say.split(/\s+/).length * 0.35);
      voiceFree = end;
      lines.push({ at: start, end, move: d.move, say: d.say, words: d.words ?? 'bank' });
      playing.push({ end, d });
    }
    if (d.effects.includes('judge')) {
      judges.push(ev.at + 1);
      judged = code;
    }
    return d;
  };
  const due = (at: number): void => {
    for (;;) {
      const nextPlay = playing[0];
      const nextJudge = judges[0];
      if (nextPlay && nextPlay.end <= at && (nextJudge === undefined || nextPlay.end <= nextJudge)) {
        playing.shift();
        dispatch({ kind: 'spoken', at: nextPlay.end, move: nextPlay.d.move, line: nextPlay.d.say ?? '', outcome: 'played' });
      } else if (nextJudge !== undefined && nextJudge <= at) {
        judges.shift();
        dispatch({ kind: 'judged', at: nextJudge, version: 1, result: SUMMARY_V1 });
      } else return;
    }
  };
  /** Ticks every whole second up to `to`, playing what is due. */
  const wait = (to: number): void => {
    for (let at = Math.floor(now) + 1; at <= to; at += 1) {
      due(at);
      dispatch({ kind: 'tick', at });
    }
    due(to);
    now = Math.max(now, to);
  };
  dispatch({ kind: 'start', at: 0 });
  /** A turn after `quiet` seconds of quiet (after the voice too). Returns its decision and close time. */
  const say = (s: Say, quiet = 1.5) => {
    const dropped = s.dropLast ? playing.pop() : undefined;
    if (dropped) voiceFree = Math.min(voiceFree, lines.pop()?.at ?? voiceFree);
    const at = s.at ?? Math.max(now, voiceFree) + quiet;
    wait(at);
    dispatch({ kind: 'floor', at, open: true });
    const end = at + Math.max(1, s.text.split(/\s+/).length * 0.4);
    const close = s.typed ? at : end + (s.gap ?? 2.5);
    const turn: CandidateTurn = {
      id: `t${rows.length}`, text: s.text, draft: s.text, typed: s.typed === true, lang: 'en',
      closedBy: s.typed ? 'typed' : 'silence', startedAt: at,
      info: { text: s.text, category: s.cat, also: [], approach: null, time: null, space: null, edgeIds: [], ...s.info },
    };
    const facts = s.facts ?? evidenceFacts(code, judged);
    const request = { at: close, heardAt: s.typed ? at : end, turn, facts };
    if (dropped) dispatch({ kind: 'spoken', at: close, move: dropped.d.move, line: dropped.d.say ?? '', outcome: 'dropped' });
    const brief = p.brief(request);
    const brain = cell ? cell(brief) : null;
    const d = dispatch({ kind: 'turn', ...request, brain });
    turns.push({ at: close, text: s.text, owed: brief.mustReply, d });
    dispatch({ kind: 'floor', at: close, open: false });
    now = close;
    return { d, close, end };
  };
  const setCode = (next: string, at = Math.max(now, voiceFree) + 1): void => {
    wait(at);
    code = next;
    dispatch({ kind: 'codeChanged', at, lines: next.split('\n').length, chars: next.length });
  };
  /** The interviewer's last line. */
  const lastLine = (): Line | undefined => lines.at(-1);
  return { p, rows, lines, turns, wait, say, setCode, lastLine, now: () => now, code: () => code };
}

export type Conversation = ReturnType<typeof converse>;

const DP = { approach: { id: 'dp-bottom-up', quality: 'optimal' } } as const;

/** The verifier's scenario f answers (wave-6 check), with the category the cue rules give them. */
export function answerFor(question: string, n: { approach: number }): Say {
  if (/complexity|how fast|memory/i.test(question)) {
    return { text: 'the time is O of amount times coins and the space is O of amount', cat: 'complexity', info: { time: 'O(n*k)', space: 'O(n)' } };
  }
  if (/edge|other (?:cases|inputs)|what if|empty/i.test(question)) {
    return { text: 'if the amount is zero we return zero and if no coins fit we return minus one', cat: 'edgeCase', info: { edgeIds: ['zero-amount', 'impossible'] } };
  }
  if (/run|test/i.test(question)) return { text: "okay I'll run the tests then", cat: 'willRun', gap: 1.2 };
  if (/change|fix/i.test(question)) return { text: 'I would make the table one longer', cat: 'answer' };
  if (/code|write|implement/i.test(question)) return { text: "okay I'll do it then", cat: 'startCoding' };
  if (/return|line|index|crash|error|why|long|cause|values/i.test(question)) {
    return { text: 'the array is one too short so the last index is out of range', cat: 'answer' };
  }
  if (/example|walk me through|step by step|approach|solve|think/i.test(question)) {
    n.approach += 1;
    return n.approach === 1
      ? { text: 'I would use dynamic programming with a table of size amount plus one', cat: 'approach', info: DP }
      : { text: 'for amount eleven with coins one two and five we fill the table from zero up and take the minimum over the coins', cat: 'tracing' };
  }
  return { text: 'yes that is right', cat: 'answer' };
}

/** Scenario f (wave-6 check) at the policy level: things said to the interviewer, then answers to its questions. */
export function scenarioF(cell: Cell | null): Conversation {
  const c = converse(cell);
  const direct: Say[] = [
    { text: 'can the amount be zero', cat: 'question', gap: 1.2 },
    { text: 'sorry can you repeat that', cat: 'repeat', gap: 1.2 },
    { text: 'could you say that more slowly please', cat: 'slower', gap: 1.2 },
    { text: 'how much time do I have left', cat: 'timeAsk', gap: 1.2 },
    { text: 'is it okay if I use dynamic programming here', cat: 'checkIdea', gap: 1.2 },
    { text: 'how do I say this word in English, the table that remembers answers', cat: 'howToSay', gap: 1.2 },
  ];
  for (const s of direct) c.say(s);
  const n = { approach: 0 };
  let answered = '';
  let coded = false;
  for (let k = 0; k < 24 && c.now() < 420; k += 1) {
    c.wait(c.now() + 2);
    const last = c.lastLine();
    const asks = last && last.say.includes('?') && last.say !== answered ? last.say : null;
    if (asks !== null) {
      answered = asks;
      c.say(answerFor(asks.split(/(?<=[.!?])\s+/).filter((x) => x.includes('?')).join(' '), n));
      continue;
    }
    if (!coded) {
      coded = true;
      c.setCode(CODE_V1);
      c.say({ text: 'can you check line 10 for me', cat: 'codeQuestion', gap: 1.2, facts: evidenceFacts(CODE_V1, null, [10]) });
      c.say({ text: 'let me run it first', cat: 'willRun', gap: 1.2 });
      c.say({ text: "I think I'm done", cat: 'done', gap: 1.2 });
      continue;
    }
    // Nothing asked: the script codes in silence until the interviewer checks in (90 s).
    c.wait(c.now() + 95);
  }
  c.wait(c.now() + 20);
  return c;
}

/** f3-coding (wave-7 check): an unasked approach and complexity, then code and thinking aloud. */
export function f3Coding(cell: Cell | null): Conversation {
  const c = converse(cell);
  c.say({ text: "I would use dynamic programming with a table, that's what I'm going with", cat: 'approach', info: DP });
  c.say({ text: 'the time is O of amount times coins and the space is O of amount', cat: 'complexity', info: { time: 'O(n*k)', space: 'O(n)' } });
  c.setCode(CODE_V1, c.now() + 5);
  for (const text of ['hmm let me think about it', 'give me a second', 'okay so now I need a loop here', 'so the table holds the']) {
    c.say({ text, cat: 'thinking' }, 3);
    c.wait(c.now() + 8);
  }
  c.wait(c.now() + 20);
  return c;
}
