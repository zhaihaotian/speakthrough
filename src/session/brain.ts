// v0.3, layer 3: one interviewerTurn call per closed turn, and which engine runs it. Gemini Nano
// words replies only when routing.deviceBrain is true (wave 4, decision 1: it measured too slow and
// too often wrong). With it false, private mode never calls the brain (layer 1 answers at once,
// with no banner, no privacy row and no meter entry) and hybrid falls from the cloud to the rules.
// Hybrid: the cloud first; 2 misses in a row, a 429 or going offline move LATER turns to the device
// (or to the rules), and the cloud is tried again after routing.brain.cloudRetryAfterMs. The device: 2
// timeouts in a row (a wedged model) move later turns to the rules, and the device is tried again
// after the same time. An engine that does not exist here (miss 'unavailable' / 'refused') is
// skipped for the rest of the interview without a banner. A cloud miss that came fast (offline,
// 429, a bad answer) gives the same turn to the next engine in the time left; a timeout does not
// (its time is spent). Only a device attempt that had its full deadline counts toward demoting it:
// a fallback in the cloud's left-over time is not a fair test of a model that needs up to 4 s.
// Wave 9, decision 2: a miss counts toward a switch only on a turn whose words could be said
// (`mustReply` or `maySpeak`); a turn the brief keeps silent is still sent (the verdict can make it
// addressed: supervise.ts recomputes the brief with the verdict's kind), but its timeout or bad
// answer says nothing about the cloud the candidate is waiting on. While the cloud is switched off,
// a turn that owes a reply or is addressed still tries it with the normal deadline; only optional
// turns wait for the retry time. A call the app cancels (End, dispose) is never a miss.
// Wave 10, decision 3 (review M1): while the cloud is off, the device answers when it can, as before
// wave 9; with no device the cloud is the only model left, and layer 1 may no longer word a reply,
// so every turn whose words could be said (and every second attempt) still tries the cloud. Only
// a turn the brief keeps silent waits for the retry time. A cloud attempt is hedged (brainRequest.ts).

import type {
  BrainEngine, BrainNotes, BrainTurn, CandidateTurn, InterviewerStyle, InterviewerView, MissReason, Problem, TurnBrief, Turn,
} from '@/contracts';
import { createBrainRequest } from './brainRequest';
import type { SessionCore } from './core';

type Engine = BrainEngine | 'rules';

/** A fast cloud miss tries the next engine in the same turn only with at least this much time left. */
export const FALLBACK_MIN_MS = 1000;

export interface Brain {
  /** Where the next turn's brain runs. */
  readonly engine: Engine;
  /**
   * The engine a call with this brief would try first: `engine`, or the cloud once the retry time
   * has come, or the cloud at once for a turn that owes a reply or is addressed (wave 9).
   */
  nextFor(brief: TurnBrief, again?: boolean): Engine;
  /**
   * The brain's turn, or null (not called, missed, timed out, stopped, disposed). `again`: a later
   * attempt for a turn the policy left unanswered (wave 10): it is hedged and tries a model like a
   * turn that owes a reply. `signal` stops the call (never a miss).
   */
  call(args: {
    brief: TurnBrief; turn: CandidateTurn; code: string; recent: Turn[]; again?: boolean; signal?: AbortSignal;
    /** Wave 10b: on a later attempt, the last attempt's words and why they were not used (sent to the model). */
    retry?: { say: string | null; why: string };
  }): Promise<BrainTurn | null>;
  /**
   * Wave 10: a model engine can still be asked in this interview (hybrid, and the cloud is not gone
   * or offline, or the device brain is usable). False in private mode. When false, layer 1 words replies.
   */
  modelAskable(): boolean;
  /**
   * Wave 10 (lead): hybrid, the browser is offline and the device brain cannot answer. A turn then
   * gets one attempt (it fails fast) and the offline system line.
   */
  offlineOnly(): boolean;
  /** Static notes for the interview (never the reference or slow solution). */
  readonly notes: BrainNotes;
  /**
   * May the on-device model run at all (prepareInterview at Start)? It also hears turns, so this
   * stays true in private mode when the device brain is off; the AI layer then makes no brain base.
   */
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

/** A reply is owed, or the candidate spoke to the interviewer: the cloud is worth a try even while switched off. */
function urgent(brief: TurnBrief): boolean {
  return brief.mustReply === true || brief.addressed === true;
}

/** The brain's words could be said on this turn: only then does its miss count toward a switch. */
function counts(brief: TurnBrief): boolean {
  return brief.mustReply === true || brief.maySpeak === true;
}

export function createBrain(core: SessionCore, view: (patch: Partial<InterviewerView>) => void): Brain {
  const { deps, timers } = core;
  const mode = deps.interviewMode ?? null;
  const modelHere = deps.onDevice === 'available' && deps.cloudMode !== true;
  // Read once at Start: the routing of an interview does not change under it mid-way.
  const deviceUsable = modelHere && deps.routing().deviceBrain === true;
  const gone = new Set<BrainEngine>();
  let current: Engine = mode === 'hybrid' ? 'cloud' : deviceUsable ? 'device' : 'rules';
  let cloudMisses = 0;
  /** When later turns left the cloud (for the retry); null while on the cloud or never switched. */
  let leftCloudAt: number | null = null;
  let deviceTimeouts = 0;
  /** When later turns left a wedged device for the rules (for the retry); null otherwise. */
  let leftDeviceAt: number | null = null;
  const notes = brainNotes(deps.problem, deps.style);
  const request = createBrainRequest(core, notes);

  /** The device was demoted for timeouts and its retry time has not come yet. */
  function deviceResting(): boolean {
    return leftDeviceAt !== null && timers.now() - leftDeviceAt < deps.routing().brain.cloudRetryAfterMs;
  }

  /** The engine after `engine` in this mode's order, skipping the ones that do not exist here. */
  function after(engine: Engine): Engine {
    const order: Engine[] = mode === 'hybrid' ? ['cloud', 'device', 'rules'] : ['device', 'rules'];
    for (const next of order.slice(order.indexOf(engine) + 1)) {
      if (next === 'rules') return 'rules';
      if (next === 'device' && (!deviceUsable || gone.has('device') || deviceResting())) continue;
      if (!gone.has(next)) return next;
    }
    return 'rules';
  }

  function moveTo(next: Engine, reason: NonNullable<InterviewerView['lastSwitch']>['reason'] | null): void {
    const from = current;
    current = next;
    // Later turns run on the device again: its old demotion no longer applies.
    if (next === 'device') {
      leftDeviceAt = null;
      deviceTimeouts = 0;
    }
    if (reason !== null && from !== next) view({ engine: current, lastSwitch: { at: core.nowSec(), from, to: next, reason } });
    else view({ engine: current });
  }

  /**
   * The engine this turn tries: the current one, or the cloud again once the retry time has come.
   * While the cloud is off and the device answers, the device answers every turn (review M1); with
   * no device to answer, a turn that owes a reply, is addressed, may be answered, or is asked again
   * tries the cloud at once (wave 9 decision 2, wave 10 decision 3).
   */
  function choose(brief: TurnBrief, again = false): Engine {
    const retryMs = deps.routing().brain.cloudRetryAfterMs;
    const cloudOff = mode === 'hybrid' && current !== 'cloud' && leftCloudAt !== null && !gone.has('cloud');
    if (cloudOff && timers.now() - (leftCloudAt ?? 0) >= retryMs) return 'cloud';
    if (current === 'rules' && leftDeviceAt !== null && !gone.has('device') && timers.now() - leftDeviceAt >= retryMs) return 'device';
    if (cloudOff && current === 'rules' && (again || urgent(brief) || counts(brief))) return 'cloud';
    return current;
  }

  /** False only in private mode or when every engine is gone for good (unavailable / refused); offline stays true (lead). */
  function modelAskable(): boolean {
    if (mode !== 'hybrid') return false;
    return !gone.has('cloud') || (deviceUsable && !gone.has('device'));
  }

  function offlineOnly(): boolean {
    return mode === 'hybrid' && !deps.online() && !(deviceUsable && !gone.has('device'));
  }

  /** The turn whose miss already counted toward a switch: its later attempts add none (lead, wave 10). */
  let missCountedFor: string | null = null;

  function deadlineOf(engine: BrainEngine): number {
    const brain = deps.routing().brain;
    return engine === 'cloud' ? brain.cloudDeadlineMs : brain.deviceDeadlineMs;
  }

  /** A device turn that answered or timed out: wedged-device bookkeeping. */
  function deviceOutcome(ok: boolean, timedOut: boolean, retrying: boolean): void {
    if (ok) {
      deviceTimeouts = 0;
      if (retrying) {
        leftDeviceAt = null;
        moveTo('device', 'back');
      }
      return;
    }
    if (!timedOut) return;
    if (retrying) {
      leftDeviceAt = timers.now();
      return;
    }
    deviceTimeouts += 1;
    if (deviceTimeouts >= deps.routing().brain.missesBeforeSwitch && current === 'device') {
      deviceTimeouts = 0;
      leftDeviceAt = timers.now();
      moveTo('rules', 'misses');
    }
  }

  /** A cloud miss (not 'unavailable' / 'refused'): which engine later turns use. */
  function cloudMissed(miss: MissReason, retrying: boolean): void {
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

  async function call(input: Parameters<Brain['call']>[0]): Promise<BrainTurn | null> {
    const again = input.again === true;
    // The attempts for one turn are at most one miss toward missesBeforeSwitch.
    const counted = counts(input.brief) && !(again && missCountedFor === input.turn.id);
    let engine = choose(input.brief, again);
    let budget = engine === 'rules' ? 0 : deadlineOf(engine);
    const total = budget;
    const started = timers.now();
    while (engine !== 'rules' && core.alive() && input.signal?.aborted !== true) {
      const retrying = engine === 'cloud' ? current !== 'cloud' : current === 'rules' && leftDeviceAt !== null;
      // A turn that needs no reply gets one request, never a hedge (wave 10).
      const outcome = await request.attempt(engine, budget, input, { hedge: counts(input.brief) || again, signal: input.signal });
      if ('turn' in outcome) {
        if (engine === 'cloud') {
          cloudMisses = 0;
          if (retrying) {
            leftCloudAt = null;
            moveTo('cloud', 'back');
          }
        } else deviceOutcome(true, false, retrying);
        return outcome.turn;
      }
      const miss = outcome.miss;
      if (miss === 'aborted') return null;
      const left = total - (timers.now() - started);
      if (miss === 'unavailable' || miss === 'refused') {
        // That engine does not exist here: skip it for good, at once, without a banner.
        gone.add(engine);
        if (engine === current) moveTo(after(engine), null);
        const next = retrying ? current : after(engine);
        if (next === 'rules' || next === 'cloud' || left < 300) return null;
        engine = next;
        budget = Math.min(left, deadlineOf(next));
        continue;
      }
      if (engine === 'device') {
        deviceOutcome(false, counted && miss === 'timeout' && budget >= deadlineOf('device'), retrying);
        return null;
      }
      // A 429 or going offline says the cloud is not there, whatever the turn; any other miss says
      // something about it only on a turn whose words could be said.
      if (counted || miss === 'quota' || miss === 'offline') cloudMissed(miss, retrying);
      if (counted) missCountedFor = input.turn.id;
      // A fast miss left time: this turn still gets a brain, from the next engine.
      const next = retrying ? current : after('cloud');
      if (miss === 'timeout' || next !== 'device' || left < FALLBACK_MIN_MS) return null;
      engine = next;
      budget = Math.min(left, deadlineOf(next));
    }
    return null;
  }

  return {
    get engine() {
      return current;
    },
    nextFor: choose,
    call,
    modelAskable,
    offlineOnly,
    notes,
    deviceMayRun: modelHere && (mode === 'private' || mode === 'hybrid'),
  };
}
