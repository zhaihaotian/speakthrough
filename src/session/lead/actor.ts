// Lead mode, the session's side of the model interviewer: what the model is told (notes, facts
// computed by code, the transcript, the turn), the cloud call with one retry, the Brain the turn
// path calls for each closed turn, the 'act' effect for session moments (hidden tests finished, a
// long silence), and refineTurn: Gemini Nano cleans the turn's recognised text on the device, in
// parallel, and the transcript line takes its words.

import { MAX_REPLY_WORDS, cleanReply } from './reply';
import type {
  BrainTurn, CandidateTurn, InterviewerAct, LeadNotes, PolicyEvent, PolicyView, Problem, RunResult, TaskIO, Turn,
} from '@/contracts';
import type { Brain } from '../brain';
import { brainNotes } from '../brain';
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

function shell(act: InterviewerAct, latencyMs: number): BrainTurn {
  const say = act.reply.trim();
  return {
    verdict: {
      heard: '', kind: 'thinking', also: [], answersPending: false, approach: null, time: act.time, space: act.space, edgeIds: [],
      answerValue: null, lineRefs: [], act: say ? 'reply' : 'silent', say: say || null, intent: null, guardNote: null,
    },
    engine: 'cloud', latencyMs, act,
  };
}

export interface LeadActor {
  /** The turn path's brain in lead mode: one interviewerAct call (plus one retry) per closed turn. */
  readonly brain: Brain;
  /** Effect 'act': asks the model about a session moment, then queues an 'acted' event. */
  act(step: Step): void;
}

export function createLeadActor(core: SessionCore, enqueue: (make: () => PolicyEvent, origin: Origin) => void): LeadActor {
  const { problem, store, memory } = core;
  const notes = leadNotes(problem);
  const reference = problem.hidden.referenceSolution;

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
      judgeFact(view.lastJudge ?? null, view.lastJudge != null && memory.judgedCodeSeen !== now.code),
      view.checklist.hintsUsed > 0 ? `Hints given so far: ${view.checklist.hintsUsed}, up to level ${view.hintLevel} of 5.` : 'Hints given so far: none.',
      // Only the next rung is shown (the owner, 2026-11-26): a model that holds the whole ladder and
      // the solution's steps tends to say them; one that holds only the next hint cannot leak more.
      nextHint(view.hintLevel ?? 0),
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
    let turns: Turn[] = (end < 0 ? all : all.slice(0, end))
      .filter((l) => l.who !== 'system' && !memory.privateLineIds.has(l.id))
      .map((l) => ({ who: l.who === 'you' ? 'you' : 'interviewer', text: l.text }));
    if (read !== own) turns = withoutJoinedParts(turns, read, own);
    return { lines: turns.slice(-TRANSCRIPT_LINES), earlier: Math.max(0, turns.length - TRANSCRIPT_LINES) };
  }

  /**
   * The model's decision, asked again once when the call failed or (`needWords`, or the model says
   * the candidate addressed it) when it left no usable words. null when both calls failed.
   */
  async function ask(input: Omit<ActInput, 'note'>, note: string | null, needWords: boolean, signal?: AbortSignal): Promise<{ act: InterviewerAct; latencyMs: number } | null> {
    let last: { act: InterviewerAct; latencyMs: number } | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const retry = attempt > 0 ? RETRY_NOTE : null;
      const result = await core.call('interviewerAct', { ...input, note: [note, retry].filter(Boolean).join(' ') || null }, {
        capMs: ACT_CAP_MS, ...(signal ? { signal } : {}),
      });
      if (signal?.aborted || !core.alive()) return null;
      if (core.deps.online()) core.privacy('cloud', 'Interviewer turn', 'your words + code + test results');
      if (!result.ok) continue;
      last = { act: result.value.value, latencyMs: result.value.latencyMs };
      if (cleanReply(last.act.reply, reference) !== '' || !(needWords || last.act.addressed)) return last;
    }
    return last;
  }

  async function refine(turn: CandidateTurn): Promise<void> {
    const line = store.get().lines.find((l) => l.id === turn.id);
    if (!line || turn.typed || line.typed === true || (line.lang ?? 'en') !== 'en') return;
    const heard = line.text;
    const vocabulary = [...problem.hidden.approaches.map((a) => a.name), ...buildVocabulary(problem, store.get().code)];
    const result = await core.ask('refineTurn', { text: heard, vocabulary }, { capMs: REFINE_CAP_MS });
    const text = result?.value.text.replace(/\s+/g, ' ').trim() ?? '';
    if (!result || text === '' || text === heard || !core.alive()) return;
    if (result.source !== 'cloud') core.privacy('device', 'Clean up your words', 'your words');
    // Fixing words keeps their number; a model that rewrote or answered is not used.
    const before = heard.split(' ').length;
    const after = text.split(' ').length;
    if (after < before * 0.7 || after > before * 1.3 + 1 || after > before + MAX_REPLY_WORDS) return;
    const now = store.get().lines.find((l) => l.id === turn.id);
    if (!now || now.text !== heard) return;
    core.patchLine(turn.id, { text, heardLocal: heard, heardBy: result.source });
  }

  const brain: Brain = {
    engine: 'cloud',
    nextFor: () => 'cloud',
    modelAskable: () => true,
    offlineOnly: () => false,
    notes: brainNotes(problem, core.deps.style),
    // No device brain in lead mode (nothing to prepare at Start).
    deviceMayRun: false,
    async call(args) {
      void refine(args.turn).catch((err: unknown) => { console.warn('[session] refineTurn failed', err); });
      const own = store.get().lines.find((l) => l.id === args.turn.id)?.text ?? args.turn.text;
      const { lines, earlier } = transcript(args.turn.id, args.turn.text, own);
      const got = await ask(
        { notes, facts: facts(), code: args.code, transcript: lines, earlier, turn: args.turn.text }, null, false, args.signal,
      );
      return got ? shell(got.act, got.latencyMs) : null;
    },
  };

  function act(step: Step): void {
    const request = step.decision.act;
    if (!request) return;
    const askedAt = step.event.at;
    void (async () => {
      const done = core.thinking();
      let got: { act: InterviewerAct; latencyMs: number } | null = null;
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

  return { brain, act };
}
