// v0.3: the interviewer's lines on their way out. A line plays only when the floor allows it, and
// every line ends in exactly one 'spoken' event: 'played', 'interrupted' (cut off while playing) or
// 'dropped' (never started). Rules (docs/briefs/iter2/session.md, Ordering 4):
// - an unprompted line (Decision.unprompted) needs no open turn and routing.floor.unpromptedQuietMs
//   of quiet; a turn opening first, or unpromptedGiveUpMs passing, drops it;
// - any other line waits while a candidate turn is open or a closed one is still in the pipeline;
//   when that turn turns out to be filler it plays, when it is a real turn it is dropped before
//   that turn's brief (dropWaiting);
// - a line already playing is never dropped;
// - lines play in order, except that a reply passes an unprompted line still waiting for quiet.

import type { AiSource, InterviewerMove, PolicyEvent } from '@/contracts';
import type { SessionCore } from './core';
import type { Voice } from './voice';

export type Outcome = 'played' | 'interrupted' | 'dropped';

export interface OutLine {
  move: InterviewerMove;
  text: string;
  words: 'bank' | 'brain';
  source: AiSource | 'bank';
  latencyMs: number | null;
  hintLevel: number | null;
  unprompted: boolean;
  /** Never give this line to the cloud voice. */
  localOnly: boolean;
  /** The candidate cannot cut it off, and it is never dropped (the opening). */
  protect: boolean;
  rate?: number;
  /** A replay of a line already in the transcript: no new transcript line. */
  replay?: boolean;
}

export interface Outbox {
  /** Queues a line; resolves with how it ended. */
  push(line: OutLine): Promise<Outcome>;
  /** A candidate turn opened: waiting unprompted lines are dropped. */
  turnOpened(): void;
  /**
   * A real turn is about to be briefed: replies that have not started are dropped. Their 'spoken'
   * 'dropped' events are returned, not told: the caller dispatches them inside its own queue job,
   * before the brief.
   */
  dropWaiting(): Extract<PolicyEvent, { kind: 'spoken' }>[];
  /** Something the gate reads changed: try to play. */
  pump(): void;
  /** Nothing waiting and nothing playing. */
  readonly idle: boolean;
  /** Interview over: waiting lines end as 'dropped' without telling the policy. */
  shutdown(): void;
}

export interface OutboxDeps {
  /** A candidate turn is open, or a closed one has not been dispatched yet. */
  floorTaken(): boolean;
  /** Milliseconds since the candidate last made a sound or a word changed. */
  quietMs(): number;
  /** Hands a 'spoken' event to the policy, in order with everything else. */
  tell(event: Extract<PolicyEvent, { kind: 'spoken' }>): void;
}

interface Waiting {
  line: OutLine;
  queuedAt: number;
  done: (outcome: Outcome) => void;
}

const POLL_MS = 100;

export function createOutbox(core: SessionCore, voice: Voice, deps: OutboxDeps): Outbox {
  const { timers, store } = core;
  const waiting: Waiting[] = [];
  let playing: Waiting | null = null;
  let stopPoll: (() => void) | null = null;
  let closed = false;

  function tell(item: Waiting, outcome: Outcome): void {
    item.done(outcome);
    if (closed || !core.live()) return;
    deps.tell({ kind: 'spoken', at: core.secAt(timers.now()), move: item.line.move, line: item.line.text, outcome });
  }

  function drop(item: Waiting): void {
    const i = waiting.indexOf(item);
    if (i >= 0) waiting.splice(i, 1);
    tell(item, 'dropped');
  }

  function poll(): void {
    if (waiting.length === 0 || closed) {
      stopPoll?.();
      stopPoll = null;
      return;
    }
    stopPoll ??= timers.every(POLL_MS, pump);
  }

  function mayPlay(item: Waiting): boolean {
    if (item.line.unprompted) {
      const floor = core.deps.routing().floor;
      return !deps.floorTaken() && deps.quietMs() >= floor.unpromptedQuietMs;
    }
    return !deps.floorTaken();
  }

  async function play(item: Waiting): Promise<void> {
    playing = item;
    const { line } = item;
    if (!line.replay) {
      core.addLine({
        who: 'interviewer', text: line.text, source: line.source, latencyMs: line.latencyMs, hintLevel: line.hintLevel,
        words: line.words,
      });
      if (line.move === 'hint') store.update((view) => ({ ...view, hints: { ...view.hints, lastText: line.text } }));
    }
    const result = await voice.speak(line.text, {
      localOnly: line.localOnly, protect: line.protect, ...(line.rate !== undefined ? { rate: line.rate } : {}),
    });
    playing = null;
    tell(item, result.interrupted ? 'interrupted' : 'played');
    pump();
  }

  function pump(): void {
    if (closed || !core.alive()) return;
    const giveUpMs = core.deps.routing().floor.unpromptedGiveUpMs;
    const now = timers.now();
    for (const item of [...waiting]) {
      if (item.line.unprompted && now - item.queuedAt >= giveUpMs) drop(item);
    }
    // A reply may pass an unprompted line that still waits for quiet: the candidate's question is
    // answered first, and the unprompted line keeps its own gate.
    const next = playing || !core.live() ? undefined : waiting.find(mayPlay);
    if (next) {
      waiting.splice(waiting.indexOf(next), 1);
      play(next).catch((err: unknown) => { console.warn('[session] could not play a line', err); });
    }
    poll();
  }

  return {
    push(line) {
      if (closed || !core.live()) return Promise.resolve('dropped');
      return new Promise<Outcome>((done) => {
        waiting.push({ line, queuedAt: timers.now(), done });
        pump();
      });
    },
    turnOpened() {
      for (const item of [...waiting]) if (item.line.unprompted && !item.line.protect) drop(item);
      poll();
    },
    dropWaiting() {
      // Unprompted lines are not replies: they wait for the quiet after this turn (or are dropped
      // by the next turn opening, or by the give-up time).
      const events: Extract<PolicyEvent, { kind: 'spoken' }>[] = [];
      for (const item of [...waiting]) {
        if (item.line.protect || item.line.unprompted) continue;
        waiting.splice(waiting.indexOf(item), 1);
        item.done('dropped');
        if (!closed && core.live()) {
          events.push({ kind: 'spoken', at: core.secAt(timers.now()), move: item.line.move, line: item.line.text, outcome: 'dropped' });
        }
      }
      poll();
      return events;
    },
    pump,
    get idle() {
      return waiting.length === 0 && playing === null;
    },
    shutdown() {
      closed = true;
      stopPoll?.();
      stopPoll = null;
      for (const item of waiting.splice(0)) item.done('dropped');
    },
  };
}
