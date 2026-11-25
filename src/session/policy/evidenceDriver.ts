// Test helper: replays the evidence session (src/session/fixtures/evidenceCoinChange.ts) through
// the real policy, standing in for the session controller's ordering rules (session.md "Ordering"):
// floor events around each turn, brief → turn dispatch, playback with 'spoken' events, unprompted
// lines that wait for the floor and 2.5 s of quiet, waiting lines dropped when a new turn closes,
// the judge answering the 'judge' effect. Track S uses the scripted brain, track R none.

import { getProblem } from '@/content';
import type {
  BrainTurn, CandidateTurn, CodeFacts, Decision, InterviewerConfig, InterviewerStyle, Policy, PolicyEvent, PolicyInit, PolicyView, TurnBrief,
} from '@/contracts';
import {
  CODE_AT_464_NO_COLON, CODE_AT_464_PARSES, CODE_V1, CODE_V2, EVIDENCE_DONE_BUTTON_AT, EVIDENCE_PROBLEM_ID,
  EVIDENCE_SEGMENTS, EVIDENCE_STYLE, EVIDENCE_TURNS, SUMMARY_V1, SUMMARY_V2, SYNTAX_AT_464_NO_COLON, layer1Info,
  scriptedBrainTurn, turnLang, turnText,
} from '../fixtures/evidenceCoinChange';
import { createPolicy } from '../policy';

export type Track = 'S' | 'R';

export const EVIDENCE_CONFIG: InterviewerConfig = { totalSec: null, stuckAfterSec: 90, warnAtSecLeft: [900, 600], maxHintLevel: 5 };

export function evidenceInit(style: Partial<InterviewerStyle> = {}): PolicyInit {
  const problem = getProblem(EVIDENCE_PROBLEM_ID);
  if (!problem) throw new Error('coin-change is missing from the problem bank');
  return { problem, style: { ...EVIDENCE_STYLE, ...style }, config: EVIDENCE_CONFIG };
}

const ADDRESSED_CLOSE = new Set(['question', 'codeQuestion', 'checkIdea', 'clarifyLast', 'willRun', 'done']);

/** The candidate turn ending with segment `lastSeg`, as the controller would hand it over on a track. */
export function evidenceTurn(lastSeg: number, track: Track, closedAt: number): CandidateTurn {
  const segs = EVIDENCE_TURNS.find((t) => t[t.length - 1] === lastSeg) ?? [lastSeg];
  const first = EVIDENCE_SEGMENTS[segs[0] ?? lastSeg];
  // Track R: the draft, except a Chinese turn, whose English comes from the Translator path (session).
  const draftInfo = layer1Info(lastSeg, 'draft');
  const useHeard = track === 'S' || draftInfo === null;
  const info = useHeard ? layer1Info(lastSeg, 'heard') : draftInfo;
  if (!info) throw new Error(`no info for ${lastSeg}`);
  return {
    id: `turn-${lastSeg}`, text: useHeard ? turnText(lastSeg, 'heard') : turnText(lastSeg, 'draft'),
    draft: turnText(lastSeg, 'draft'), typed: false, lang: useHeard ? turnLang(lastSeg) : 'en', closedBy: 'silence',
    startedAt: first?.startedAt ?? closedAt, info,
  };
}

export function codeLines(code: string): number {
  return code.split('\n').filter((l) => l.trim() !== '').length;
}

/** CodeFacts built by hand from the fixture's code (no runner or session code). */
export function evidenceFacts(code: string | null, judged: string | null, named: number[] = []): CodeFacts {
  const lines = code === null ? [] : code.replace(/\n$/, '').split('\n');
  return {
    lines: named.filter((n) => n >= 1 && n <= lines.length).map((n) => ({ line: n, text: lines[n - 1] ?? '' })),
    missingLines: named.filter((n) => n < 1 || n > lines.length),
    syntax: code === null ? null : code === CODE_AT_464_NO_COLON ? { ...SYNTAX_AT_464_NO_COLON } : { ok: true, line: null, message: null },
    codeLines: lines.length,
    changedSinceJudge: code !== judged,
  };
}

export interface Step {
  at: number;
  event: PolicyEvent;
  decision: Decision;
  brief?: TurnBrief;
  lastSeg?: number;
  floorOpen: boolean;
  /** The policy's view after the event (only with `trace`): pending ask, phase, checklist. */
  view?: Pick<PolicyView, 'pending' | 'phase' | 'checklist'>;
}

export interface Spoken {
  at: number;
  move: string;
  line: string;
  outcome: 'played' | 'interrupted' | 'dropped';
  words: string;
}

export interface ReplayOptions {
  track: Track;
  code?: 'parses' | 'noColon';
  style?: Partial<InterviewerStyle>;
  /** Stop after this time (seconds). */
  until?: number;
  /** Turns (by last segment) to leave out. */
  skip?: readonly number[];
  /** Code events to leave out (by time). */
  skipCode?: readonly number[];
  /** Replaces the track's brain for a turn (by last segment); return undefined to keep the track's. */
  brain?: (lastSeg: number, brief: TurnBrief) => BrainTurn | null | undefined;
  /** Record the policy's view after every event (Step.view). */
  trace?: boolean;
}

export interface Replay {
  policy: Policy;
  steps: Step[];
  spoken: Spoken[];
  turnStep(lastSeg: number): Step;
}

interface Waiting {
  d: Decision;
  decidedAt: number;
  start?: number;
  end?: number;
  interrupted?: boolean;
  line: string;
}

const WORD_SEC = 0.3;

/** Replays the evidence session; see the file comment. */
export function replayEvidence(opts: ReplayOptions): Replay {
  const init = evidenceInit(opts.style);
  const policy = createPolicy(init);
  const until = opts.until ?? 600;
  const steps: Step[] = [];
  const spoken: Spoken[] = [];
  const queue: Waiting[] = [];
  let floorOpen = false;
  let quietSince = 0;
  let freeAt = 0;
  let lastLine = '';
  let version = 0;
  let code: string | null = null;
  let judged: string | null = null;
  const judges: { at: number; version: number }[] = [];
  const code464 = opts.code === 'noColon' ? CODE_AT_464_NO_COLON : CODE_AT_464_PARSES;

  const dispatch = (event: PolicyEvent, extra: Partial<Step> = {}): Decision => {
    const decision = policy.dispatch(event);
    const view = opts.trace ? policy.view() : null;
    const traced = view ? { view: { pending: view.pending, phase: view.phase, checklist: view.checklist } } : {};
    steps.push({ at: event.at, event, decision, floorOpen, ...extra, ...traced });
    const speaks = decision.say !== null || decision.move === 'answer' || decision.move === 'repeat';
    if (speaks && decision.move !== 'silent') {
      const line = decision.say ?? (decision.move === 'repeat' ? lastLine : `(answer ${event.at})`);
      queue.push({ d: decision, decidedAt: event.at, line });
    }
    if (decision.effects.includes('judge')) {
      version += 1;
      judges.push({ at: event.at + 1, version });
      judged = code;
    }
    return decision;
  };
  const say = (w: Waiting, at: number, outcome: Spoken['outcome']): void => {
    spoken.push({ at, move: w.d.move, line: w.line, outcome, words: w.d.words ?? 'bank' });
    if (outcome !== 'dropped') lastLine = w.line;
    dispatch({ kind: 'spoken', at, move: w.d.move, line: w.line, outcome });
  };
  /** Plays what can be played up to `now`. */
  const pump = (now: number): void => {
    while (queue.length > 0) {
      const w = queue[0] as Waiting;
      if (w.start === undefined) {
        if (floorOpen) return;
        const start = Math.max(w.decidedAt, freeAt, w.d.unprompted ? quietSince + 2.5 : w.decidedAt);
        if (start > now) return;
        w.start = start;
        w.end = start + Math.max(1, w.line.split(/\s+/).length * WORD_SEC);
      }
      if ((w.end ?? 0) > now) return;
      queue.shift();
      freeAt = w.end ?? now;
      say(w, freeAt, w.interrupted ? 'interrupted' : 'played');
    }
  };

  type Ev = { at: number; order: number; run: () => void };
  const events: Ev[] = [];
  const add = (at: number, order: number, run: () => void): void => {
    if (at <= until) events.push({ at, order, run });
  };
  add(0, 0, () => dispatch({ kind: 'start', at: 0 }));
  for (const segs of EVIDENCE_TURNS) {
    const lastSeg = segs[segs.length - 1] ?? 0;
    if (opts.skip?.includes(lastSeg)) continue;
    const first = EVIDENCE_SEGMENTS[segs[0] ?? 0];
    const last = EVIDENCE_SEGMENTS[lastSeg];
    if (!first || !last) continue;
    const category = layer1Info(lastSeg, 'heard')?.category ?? 'thinking';
    const close = last.endedAt + (ADDRESSED_CLOSE.has(category) ? 1.2 : 2.5);
    add(first.startedAt, 1, () => {
      pump(first.startedAt);
      if (!floorOpen) {
        floorOpen = true;
        const playing = queue[0];
        if (playing?.start !== undefined && playing.start <= first.startedAt) playing.interrupted = true;
        dispatch({ kind: 'floor', at: first.startedAt, open: true });
      }
    });
    add(close, 2, () => {
      pump(close);
      // Ordering rule 4: lines still waiting when a real turn closes are dropped before its brief.
      for (const w of queue.filter((x) => x.start === undefined)) say(w, close, 'dropped');
      for (let i = queue.length - 1; i >= 0; i -= 1) if (queue[i]?.start === undefined) queue.splice(i, 1);
      const turn = evidenceTurn(lastSeg, opts.track, close);
      const named = lastSeg === 34 ? [11] : [];
      const facts = evidenceFacts(code, judged, named);
      const request = { at: close, heardAt: last.endedAt, turn, facts };
      const brief = policy.brief(request);
      const scripted = opts.track === 'S' && brief.callBrain ? scriptedBrainTurn(lastSeg, { code: opts.code ?? 'parses' }) : null;
      const override = opts.brain?.(lastSeg, brief);
      const brain = override === undefined ? scripted : override;
      dispatch({ kind: 'turn', ...request, brain }, { brief, lastSeg });
      floorOpen = false;
      quietSince = close;
      dispatch({ kind: 'floor', at: close, open: false });
      // Judge results wait for the turn (ordering rule 3): they are dispatched after it.
    });
  }
  const codeAt = (at: number, next: string | null): void => {
    if (opts.skipCode?.includes(at)) return;
    add(at, 0, () => {
      pump(at);
      code = next ?? CODE_V1.split('\n').slice(0, 6).join('\n');
      dispatch({ kind: 'codeChanged', at, lines: codeLines(code), chars: code.length });
    });
  };
  codeAt(174, null);
  codeAt(375, CODE_V1);
  codeAt(464, code464);
  codeAt(522, CODE_V2);
  add(EVIDENCE_DONE_BUTTON_AT, 0, () => {
    pump(EVIDENCE_DONE_BUTTON_AT);
    dispatch({ kind: 'doneButton', at: EVIDENCE_DONE_BUTTON_AT });
  });
  for (let at = 1; at <= until; at += 1) add(at, 3, () => undefined);

  events.sort((a, b) => a.at - b.at || a.order - b.order);
  for (const ev of events) {
    ev.run();
    // Judge results that are due, then a tick on whole seconds.
    while (judges[0] && judges[0].at <= ev.at) {
      const j = judges.shift() as { at: number; version: number };
      pump(j.at);
      dispatch({ kind: 'judged', at: j.at, version: j.version, result: j.version === 1 ? SUMMARY_V1 : SUMMARY_V2 });
    }
    if (ev.order === 3) {
      pump(ev.at);
      dispatch({ kind: 'tick', at: ev.at });
    }
  }
  pump(until + 30);
  return {
    policy, steps, spoken,
    turnStep(lastSeg) {
      const step = steps.find((s) => s.lastSeg === lastSeg);
      if (!step) throw new Error(`turn ${lastSeg} was not replayed`);
      return step;
    },
  };
}

/** The decisions dispatched between two times (inclusive start, exclusive end). */
export function between(r: Replay, from: number, to: number): Step[] {
  return r.steps.filter((s) => s.at >= from && s.at < to);
}

export function lineOf(step: Step): string {
  return step.decision.say ?? '';
}
