// The session's side of the model interviewer: what the model is told (notes, facts computed by
// code, the transcript, the turn), the cloud call with one retry of the same call, the call the
// turn path makes for each closed turn, the 'act' effect for session moments (hidden tests
// finished, a long silence), and refineTurn: Gemini Nano cleans the turn's recognised text on the
// device, in parallel, and the transcript line takes its words.

import { MAX_REPLY_WORDS, cleanReply } from './reply';
import type {
  CandidateTurn, InterviewerAct, LeadNotes, PolicyEvent, PolicyView, Problem, RunResult, TaskIO, TranscriptLine, Turn,
} from '@/contracts';
import { buildVocabulary } from '../codeFacts';
import type { SessionCore } from '../core';
import { hintOnTrackLine } from '../lines';
import { withoutJoinedParts } from '../turnJoin';
import { followOn } from '../types';
import type { Origin, Step } from '../types';

/** One interviewerAct request may take this long before it counts as failed (then one retry). */
export const ACT_CAP_MS = 8000;
/** refineTurn never holds anything up; after this the line keeps the heard text. */
export const REFINE_CAP_MS = 2000;
export const TRANSCRIPT_LINES = 14;
export const RETRY_NOTE = 'Your last answer could not be used (no words, or it held code). The candidate is waiting: reply now in one or two plain sentences.';
/** Told with a turn closed by Ask (or asked about again with Ask): the candidate wants a reply. */
export const ASK_NOTE = 'The candidate pressed Ask: they want you to respond to this turn now.';

type ActInput = TaskIO['interviewerAct']['in'];

export function leadNotes(problem: Problem): LeadNotes {
  const { hidden } = problem;
  const ladder = hidden.hints;
  return {
    title: problem.title,
    statement: problem.statement,
    examples: problem.examples.map((e) => `${e.input} -> ${e.output}`),
    entry: problem.entry.replace(/:\s*$/, ''),
    constraints: hidden.constraints.map((c) => c.fact),
    approaches: hidden.approaches.map(({ id, name, tier, time, space, summary }) => ({ id, name, tier, time, space, summary })),
    hints: [hintOnTrackLine(), ladder.leading, ladder.narrower, ladder.technique, ladder.keyStep],
    followUps: hidden.followUps.map((f, i) => ({ id: `f${i + 1}`, kind: f.kind, ask: f.ask, goodAnswer: f.goodAnswer })),
    edgeCases: hidden.edgeCases.map((e) => e.label),
  };
}

function runFact(run: RunResult | null): string {
  if (!run) return 'Run: not used yet.';
  if (run.fatal) return `Last Run: the code did not load: ${run.fatal}`;
  const checked = run.cases.filter((c) => c.ok !== null);
  const failed = checked.find((c) => c.ok === false);
  const passed = checked.filter((c) => c.ok === true).length;
  const fail = failed
    ? `; first failing input ${failed.input}: expected ${failed.expected ?? '?'}, got ${failed.output ?? 'no value'}${failed.error ? ` (error: ${failed.error})` : ''}`
    : '';
  return `Last Run: ${checked.length === 0 ? 'custom inputs only' : `${passed} of ${checked.length} examples passed`}${fail}${run.timedOut ? '; it timed out' : ''}.`;
}

function judgeFact(last: PolicyView['lastJudge'], changed: boolean): string {
  if (!last) return 'Hidden tests: not run yet.';
  const { summary: s, version } = last;
  const since = changed ? ' The code has changed since.' : '';
  if (s.error) return `Hidden tests (code version ${version}): the code did not load: ${s.error}.${since}`;
  const f = s.shortestFail;
  const crash = f?.crash ? `, raises ${f.crash.type}${f.crash.message ? `: ${f.crash.message}` : ''}${f.crash.line ? ` at line ${f.crash.line}` : ''}` : '';
  const fail = f ? `; first failure: input ${f.input}, expected ${f.expected}, got ${f.got}${crash}` : '';
  return `Hidden tests (code version ${version}): passed ${s.passed} of ${s.total}${s.tooSlow ? ', but the large input is far too slow' : ''}${fail}.${since}`;
}

/** The model's decision and how long the call took. */
export interface TurnAct {
  act: InterviewerAct;
  latencyMs: number;
}

export interface LeadActor {
  /**
   * One interviewerAct call (plus one retry) for a closed turn; null when both failed or `signal`
   * stopped it. `turn.text` is what the turn is read as (a joined turn holds the part before it).
   * A turn closed by Ask comes with ASK_NOTE, and a reply without words is asked for again.
   */
  turn(args: { turn: CandidateTurn; code: string; signal?: AbortSignal }): Promise<TurnAct | null>;
  /** Effect 'act': asks the model about a session moment, then queues an 'acted' event. */
  act(step: Step): void;
  /** An interviewerAct call is in flight (a turn's or a session moment's). */
  readonly busy: boolean;
}

export function createLeadActor(core: SessionCore, enqueue: (make: () => PolicyEvent, origin: Origin) => void): LeadActor {
  const { problem, store, memory } = core;
  const notes = leadNotes(problem);
  const reference = problem.hidden.referenceSolution;
  let calls = 0;
  /** Lines refineTurn was asked about: a turn asked about again with Ask is not cleaned twice. */
  const refined = new Set<string>();

  function facts(): string[] {
    const view = core.policy.view();
    const now = store.get();
    const left = core.secLeft();
    const covered = Object.entries(view.checklist).filter(([, v]) => typeof v === 'object').map(([k]) => k);
    const nextHint = (level: number): string => {
      const rung = notes.hints[level];
      return rung ? `Next hint, only if they ask for help (level ${level + 1}): "${rung}"` : 'No hints are left.';
    };
    const out = [
      left === null ? 'Practice mode: no time limit.' : `Time left: ${Math.floor(left / 60)} min ${left % 60} s.`,
      runFact(now.runResult),
      judgeFact(view.lastJudge, view.lastJudge !== null && memory.judgedCodeSeen !== now.code),
      view.checklist.hintsUsed > 0 ? `Hints given so far: ${view.checklist.hintsUsed}, up to level ${view.hintLevel} of 5.` : 'Hints given so far: none.',
      // Only the next rung is shown (the owner, 2026-11-26): a model that holds the whole ladder and
      // the solution's steps tends to say them; one that holds only the next hint cannot leak more.
      nextHint(view.hintLevel),
      view.followUpsAsked.length > 0 ? `Follow-ups asked: ${view.followUpsAsked.map((i) => `f${i + 1}`).join(', ')}.` : 'Follow-ups asked: none.',
      `Checklist covered: ${covered.length > 0 ? covered.join(', ') : 'nothing yet'}.`,
    ];
    if (now.judging) out.push('The hidden tests are running right now.');
    if (view.phase === 'wrapUp') out.push('The interview is in the wrap-up.');
    return out;
  }

  /** The transcript before `beforeId` (all of it when null), without the parts a joined turn re-reads. */
  function transcript(beforeId: string | null, read = '', own = ''): { lines: Turn[]; earlier: number } {
    const all = store.get().lines;
    const end = beforeId === null ? -1 : all.findIndex((l) => l.id === beforeId);
    const before = (end < 0 ? all : all.slice(0, end)).filter((l) => l.who !== 'system');
    const who = (l: TranscriptLine): Turn['who'] => (l.who === 'you' ? 'you' : 'interviewer');
    // The joined text holds the earlier parts as heard: refineTurn may have rewritten their lines
    // since, so the parts are found by the heard words. Only trailing lines are left out, so the
    // lines kept are sent as they read now.
    const heard: Turn[] = before.map((l) => ({ who: who(l), text: l.heardLocal ?? l.text }));
    const kept = read !== own ? withoutJoinedParts(heard, read, own).length : heard.length;
    const turns: Turn[] = before.slice(0, kept).map((l) => ({ who: who(l), text: l.text }));
    return { lines: turns.slice(-TRANSCRIPT_LINES), earlier: Math.max(0, turns.length - TRANSCRIPT_LINES) };
  }

  /**
   * The model's decision, asked again once when the call failed (the same request) or (`needWords`,
   * the model says the candidate addressed it, or it ends the interview) when it left no usable
   * words (then the model is told why). null when both calls failed or `signal` stopped them.
   */
  async function ask(input: Omit<ActInput, 'note'>, note: string | null, needWords: boolean, signal?: AbortSignal): Promise<TurnAct | null> {
    let last: TurnAct | null = null;
    let retry: string | null = null;
    calls += 1;
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const result = await core.call('interviewerAct', { ...input, note: [note, retry].filter(Boolean).join(' ') || null }, {
          capMs: ACT_CAP_MS, log: 'Interviewer turn', ...(signal ? { signal } : {}),
        });
        if (signal?.aborted || !core.alive()) return null;
        if (!result.ok) continue;
        last = { act: result.value.value, latencyMs: result.value.latencyMs };
        // The goodbye is owed words too: an end without them is not carried out.
        const owed = needWords || last.act.addressed || last.act.action === 'end';
        if (cleanReply(last.act.reply, reference) !== '' || !owed) return last;
        retry = RETRY_NOTE;
      }
      return last;
    } finally {
      calls -= 1;
    }
  }

  async function refine(turn: CandidateTurn): Promise<void> {
    const line = store.get().lines.find((l) => l.id === turn.id);
    if (!line || turn.typed || line.typed === true || (line.lang ?? 'en') !== 'en') return;
    const heard = line.text;
    const vocabulary = [...problem.hidden.approaches.map((a) => a.name), ...buildVocabulary(problem, store.get().code)];
    const result = await core.ask(
      'refineTurn', { text: heard, vocabulary, problemTitle: problem.title, statement: problem.statement }, { capMs: REFINE_CAP_MS, log: 'Clean up your words' },
    );
    const text = result?.value.text.replace(/\s+/g, ' ').trim() ?? '';
    if (!result || text === '' || text === heard || !core.alive()) return;
    // Fixing words keeps their number; a model that rewrote or answered is not used.
    const before = heard.split(' ').length;
    const after = text.split(' ').length;
    if (after < before * 0.7 || after > before * 1.3 + 1 || after > before + MAX_REPLY_WORDS) return;
    const now = store.get().lines.find((l) => l.id === turn.id);
    if (!now || now.text !== heard) return;
    core.patchLine(turn.id, { text, heardLocal: heard, heardBy: result.source });
  }

  async function turn(args: { turn: CandidateTurn; code: string; signal?: AbortSignal }): Promise<TurnAct | null> {
    if (!refined.has(args.turn.id)) {
      refined.add(args.turn.id);
      void refine(args.turn).catch((err: unknown) => { console.warn('[session] refineTurn failed', err); });
    }
    const line = store.get().lines.find((l) => l.id === args.turn.id);
    // The words as heard, also once refineTurn changed the line: a turn asked about again is read
    // against the same transcript as the first time.
    const own = line ? line.heardLocal ?? line.text : args.turn.text;
    const { lines, earlier } = transcript(args.turn.id, args.turn.text, own);
    const asked = args.turn.closedBy === 'ask';
    return ask(
      { notes, facts: facts(), code: args.code, transcript: lines, earlier, turn: args.turn.text }, asked ? ASK_NOTE : null, asked, args.signal,
    );
  }

  function act(step: Step): void {
    const request = step.decision.act;
    if (!request) return;
    const askedAt = step.event.at;
    void (async () => {
      const done = core.thinking();
      let got: TurnAct | null = null;
      try {
        const { lines, earlier } = transcript(null);
        got = await ask(
          { notes, facts: facts(), code: store.get().code, transcript: lines, earlier, turn: null }, request.note, request.reason === 'judged',
        );
      } finally {
        done();
      }
      if (!core.live()) return;
      enqueue(() => ({
        kind: 'acted', at: core.eventAt(), askedAt, reason: request.reason, act: got?.act ?? null, latencyMs: got?.latencyMs ?? null,
      }), followOn(step.origin));
    })().catch((err: unknown) => { console.warn('[session] the interviewer could not act', err); });
  }

  return {
    turn,
    act,
    get busy() {
      return calls > 0;
    },
  };
}
