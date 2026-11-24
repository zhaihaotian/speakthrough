// v0.3, layer 3: one interviewerTurn call per closed turn, and which engine runs it. Hybrid: the
// cloud first; 2 misses in a row, a 429 or going offline move LATER turns to the device (or to the
// rules), and the cloud is tried again after routing.brain.cloudRetryAfterMs. An engine that does
// not exist here (miss 'unavailable' / 'refused') is skipped for the rest of the interview without
// a banner. A miss is never retried on another engine within the turn (the deadline is spent),
// except that skip, which costs no time.

import { AiAbortedError, AiMissError } from '@/contracts';
import type {
  BrainEngine, BrainNotes, BrainTurn, CandidateTurn, InterviewerStyle, InterviewerView, MissReason, Problem, TurnBrief, Turn,
} from '@/contracts';
import type { SessionCore } from './core';

type Engine = BrainEngine | 'rules';

export interface Brain {
  /** Where the next turn's brain runs. */
  readonly engine: Engine;
  /** The engine the next call would try: `engine`, or the cloud once the retry time has come. */
  readonly next: Engine;
  /** The brain's turn, or null (not called, missed, timed out, disposed): layer 1 answers. */
  call(args: { brief: TurnBrief; turn: CandidateTurn; code: string; recent: Turn[] }): Promise<BrainTurn | null>;
  /** Static notes for the interview (never the reference or slow solution). */
  readonly notes: BrainNotes;
  /** May the device engine be used at all (prepareInterview at Start)? */
  readonly deviceMayRun: boolean;
}

/** The brain's static notes, from the problem. Never the reference or slow solution. */
export function brainNotes(problem: Problem, style: InterviewerStyle): BrainNotes {
  const { hidden } = problem;
  return {
    problemId: problem.id,
    title: problem.title,
    statement: problem.statement,
    examples: problem.examples.map((e) => `${e.input} -> ${e.output}`),
    entry: problem.entry.replace(/:\s*$/, ''),
    facts: hidden.constraints.map((c) => c.fact),
    edgeCases: hidden.edgeCases.map(({ id, label }) => ({ id, label })),
    approaches: hidden.approaches.map(({ id, name, summary, tier, time, space }) => ({ id, name, summary, tier, time, space })),
    style,
  };
}

export function createBrain(core: SessionCore, view: (patch: Partial<InterviewerView>) => void): Brain {
  const { deps, timers } = core;
  const mode = deps.interviewMode ?? null;
  const deviceUsable = deps.onDevice === 'available' && deps.cloudMode !== true;
  const gone = new Set<BrainEngine>();
  let current: Engine = mode === 'hybrid' ? 'cloud' : deviceUsable ? 'device' : 'rules';
  let cloudMisses = 0;
  /** When later turns left the cloud (for the retry); null while on the cloud or never switched. */
  let leftCloudAt: number | null = null;
  const notes = brainNotes(deps.problem, deps.style);

  /** The engine after `engine` in this mode's order, skipping the ones that do not exist here. */
  function after(engine: Engine): Engine {
    const order: Engine[] = mode === 'hybrid' ? ['cloud', 'device', 'rules'] : ['device', 'rules'];
    for (const next of order.slice(order.indexOf(engine) + 1)) {
      if (next === 'rules') return 'rules';
      if (next === 'device' && (!deviceUsable || gone.has('device'))) continue;
      if (!gone.has(next)) return next;
    }
    return 'rules';
  }

  function moveTo(next: Engine, reason: NonNullable<InterviewerView['lastSwitch']>['reason'] | null): void {
    const from = current;
    current = next;
    if (reason !== null && from !== next) view({ engine: current, lastSwitch: { at: core.nowSec(), from, to: next, reason } });
    else view({ engine: current });
  }

  /** The engine this turn tries: the current one, or the cloud again once the retry time has come. */
  function choose(): Engine {
    const retryMs = deps.routing().brain.cloudRetryAfterMs;
    if (mode === 'hybrid' && current !== 'cloud' && leftCloudAt !== null && !gone.has('cloud')
      && timers.now() - leftCloudAt >= retryMs) return 'cloud';
    return current;
  }

  function deadlineOf(engine: BrainEngine): number {
    const brain = deps.routing().brain;
    return engine === 'cloud' ? brain.cloudDeadlineMs : brain.deviceDeadlineMs;
  }

  async function attempt(
    engine: BrainEngine, deadlineMs: number, input: Parameters<Brain['call']>[0],
  ): Promise<{ turn: BrainTurn } | { miss: MissReason | 'aborted' }> {
    const started = timers.now();
    const result = await core.call('interviewerTurn', {
      notes,
      brief: input.brief,
      code: input.code,
      recent: input.recent,
      turn: { draft: input.turn.draft, heard: input.turn.text, typed: input.turn.typed, lang: input.turn.lang },
    }, { capMs: deadlineMs + 500, run: { engines: [engine], deadlineMs } });
    if (result.ok) {
      privacyRow(engine);
      return { turn: { verdict: result.value.value, engine, latencyMs: result.value.latencyMs ?? timers.now() - started } };
    }
    // Cut off by End: the request was already on its way, so the privacy log still lists it.
    if (result.reason === 'disposed') {
      privacyRow(engine);
      return { miss: 'aborted' };
    }
    if (result.reason === 'timeout') {
      privacyRow(engine);
      return { miss: 'timeout' };
    }
    const err = result.error;
    if (err instanceof AiAbortedError) {
      privacyRow(engine);
      return { miss: 'aborted' };
    }
    const reason: MissReason = err instanceof AiMissError ? err.reason : 'error';
    if (reason !== 'unavailable' && reason !== 'refused') privacyRow(engine);
    if (!(err instanceof AiMissError)) console.warn('[session] the interviewer brain failed', err);
    return { miss: reason };
  }

  function privacyRow(engine: BrainEngine): void {
    if (engine === 'cloud') core.privacy('cloud', 'Interviewer turn', 'your words + code + test results');
    else core.privacy('device', 'Interviewer turn', 'your words + code');
  }

  async function call(input: Parameters<Brain['call']>[0]): Promise<BrainTurn | null> {
    let engine = choose();
    let budget = engine === 'rules' ? 0 : deadlineOf(engine);
    const started = timers.now();
    while (engine !== 'rules' && core.alive()) {
      const retrying = engine === 'cloud' && current !== 'cloud';
      const outcome = await attempt(engine, budget, input);
      if ('turn' in outcome) {
        if (engine === 'cloud') {
          cloudMisses = 0;
          if (retrying) {
            leftCloudAt = null;
            moveTo('cloud', 'back');
          }
        }
        return outcome.turn;
      }
      const miss = outcome.miss;
      if (miss === 'aborted') return null;
      if (miss === 'unavailable' || miss === 'refused') {
        // That engine does not exist here: skip it for good, at once, without a banner.
        gone.add(engine);
        if (engine === current) moveTo(after(engine), null);
        const next = retrying ? current : after(engine);
        const left = budget - (timers.now() - started);
        if (next === 'rules' || next === 'cloud' || left < 300) return null;
        engine = next;
        budget = Math.min(left, deadlineOf(next));
        continue;
      }
      if (engine === 'cloud') {
        if (retrying) leftCloudAt = timers.now();
        else if (miss === 'quota' || miss === 'offline') {
          leftCloudAt = timers.now();
          moveTo(after('cloud'), miss);
        } else {
          cloudMisses += 1;
          if (cloudMisses >= deps.routing().brain.missesBeforeSwitch) {
            cloudMisses = 0;
            leftCloudAt = timers.now();
            moveTo(after('cloud'), 'misses');
          }
        }
      }
      return null;
    }
    return null;
  }

  return {
    get engine() {
      return current;
    },
    get next() {
      return choose();
    },
    call,
    notes,
    deviceMayRun: deviceUsable && (mode === 'private' || mode === 'hybrid'),
  };
}
