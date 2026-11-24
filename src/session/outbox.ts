// v0.3: the interviewer's lines on their way out. A line plays only when the floor allows it, and
// every line ends in exactly one 'spoken' event: 'played', 'interrupted' (cut off while playing) or
// 'dropped' (never started). Rules (docs/briefs/iter2/session.md, Ordering 4):
// - an unprompted line (Decision.unprompted) needs no open turn and routing.floor.unpromptedQuietMs
//   of quiet; a turn with words opening first, or unpromptedGiveUpMs passing, drops it;
// - any other line waits while a candidate turn is open or a closed one is still in the pipeline;
//   when that turn turns out to be filler it plays, when it is a real turn it is dropped before
//   that turn's brief (dropWaiting);
// - a turn the VAD opened that has no words yet (a cough, a click) holds a reply for at most
//   WORDLESS_HOLD_MS in total and drops nothing: it is most often not speech at all;
// - the closing line waits only for a turn with words that is open now: any turn after it is ended
//   by it, so neither the pipeline nor dropWaiting holds it back. An unprompted closing line (the
//   clock ran out) also waits for the quiet, but never past unpromptedGiveUpMs and is never dropped;
// - an unprompted line also waits while a closed turn is being decided (its reply may be on the way);
// - a line already playing is never dropped;
// - lines play in order, except that a reply always goes before an unprompted line: the
//   candidate's turn is answered first (wave 4, N-m1);
// - nothing starts after the closing line: when it ends, the lines still waiting end as at
//   shutdown (wave 4, N-m2).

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
  /** The line that ends the interview: a turn opened after it does not hold or drop it. */
  closing?: boolean;
}

export interface Outbox {
  /** Queues a line; resolves with how it ended. */
  push(line: OutLine): Promise<Outcome>;
  /** A candidate turn opened: waiting unprompted lines are dropped once it has words. */
  turnOpened(): void;
  /**
   * A real turn is about to be briefed: replies that have not started are dropped. Their 'spoken'
   * 'dropped' events are returned, not told: the caller dispatches them inside its own queue job,
   * before the brief.
   */
  dropWaiting(): Extract<PolicyEvent, { kind: 'spoken' }>[];
  /** Something the gate reads changed: try to play. */
  pump(): void;
  /**
   * Resolves once no line is playing, after that line's 'spoken' event was handed on, or after
   * `maxMs`. At once when nothing plays.
   */
  afterPlaying(maxMs: number): Promise<void>;
  /** Nothing waiting and nothing playing. */
  readonly idle: boolean;
  /** Interview over: waiting lines end as 'dropped' without telling the policy. */
  shutdown(): void;
}

/** The open candidate turn, as the gate sees it. */
export type OpenTurn = 'none' | 'wordless' | 'words';

/** Longest total time a turn without words holds a reply that is ready (decision 3). */
export const WORDLESS_HOLD_MS = 1200;

export interface OutboxDeps {
  /** Is a candidate turn open, and does it have words yet? */
  openTurn(): OpenTurn;
  /** A closed turn has not been dispatched yet. */
  inPipeline(): boolean;
  /**
   * A closed turn's decision is being carried out (its reply may still be on the way, for example
   * after an AI call). Holds unprompted lines only. Absent = never.
   */
  deciding?(): boolean;
  /** Milliseconds since the candidate last made a sound or a word changed. */
  quietMs(): number;
  /** Hands a 'spoken' event to the policy, in order with everything else. */
  tell(event: Extract<PolicyEvent, { kind: 'spoken' }>): void;
}

interface Waiting {
  line: OutLine;
  queuedAt: number;
  done: (outcome: Outcome) => void;
  /** Time already spent held only by turns without words. */
  wordlessMs: number;
  /** Since when a turn without words holds it now, or null. */
  wordlessSince: number | null;
}

const POLL_MS = 100;

export function createOutbox(core: SessionCore, voice: Voice, deps: OutboxDeps): Outbox {
  const { timers, store } = core;
  const waiting: Waiting[] = [];
  let playing: Waiting | null = null;
  let stopPoll: (() => void) | null = null;
  let closed = false;
  let afterPlay: (() => void)[] = [];
  /** When the current candidate turn opened, until it has words (or ends without any). */
  let openedAt: number | null = null;
  /** The gate has seen that turn open or in the pipeline (a typed turn is never seen open). */
  let sawOpened = false;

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

  function heldWordlessMs(item: Waiting, now: number): number {
    return item.wordlessMs + (item.wordlessSince === null ? 0 : now - item.wordlessSince);
  }

  function mayPlay(item: Waiting, now: number): boolean {
    const turn = deps.openTurn();
    const floor = core.deps.routing().floor;
    if (item.line.closing) {
      if (turn === 'words') return false;
      return !item.line.unprompted || deps.quietMs() >= floor.unpromptedQuietMs || now - item.queuedAt >= floor.unpromptedGiveUpMs;
    }
    if (item.line.unprompted) {
      return turn === 'none' && !deps.inPipeline() && deps.deciding?.() !== true && deps.quietMs() >= floor.unpromptedQuietMs;
    }
    if (deps.inPipeline() || turn === 'words') return false;
    return turn === 'none' || heldWordlessMs(item, now) >= WORDLESS_HOLD_MS;
  }

  /** Counts the time each reply is held only by a turn without words. */
  function trackWordless(now: number): void {
    const wordless = deps.openTurn() === 'wordless' && !deps.inPipeline();
    for (const item of waiting) {
      if (wordless) item.wordlessSince ??= now;
      else if (item.wordlessSince !== null) {
        item.wordlessMs += now - item.wordlessSince;
        item.wordlessSince = null;
      }
    }
  }

  /**
   * Unprompted lines that were waiting when the turn opened are stale once it has words (or was
   * typed). A turn without words drops nothing; a line decided during the turn keeps waiting.
   */
  function dropStaleUnprompted(): void {
    if (openedAt === null) return;
    const since = openedAt;
    const turn = deps.openTurn();
    if (turn === 'words' || deps.inPipeline()) {
      openedAt = null;
      for (const item of [...waiting]) {
        if (item.line.unprompted && !item.line.protect && !item.line.closing && item.queuedAt <= since) drop(item);
      }
    } else if (turn === 'wordless') {
      sawOpened = true;
    } else if (sawOpened) {
      // The turn ended without words. Not decided on time: a typed turn reaches the pipeline a
      // moment after it opened, and the real clock moves in between.
      openedAt = null;
    }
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
    // The interview ends with this line: a line still waiting (an unprompted one, or a reply to a
    // turn that closed while it played) would start before finish() runs a few microtasks later.
    if (line.closing) {
      shutdown();
      return;
    }
    for (const wake of afterPlay.splice(0)) wake();
    pump();
  }

  function pump(): void {
    if (closed || !core.alive()) return;
    if (waiting.length === 0) {
      poll();
      return;
    }
    const giveUpMs = core.deps.routing().floor.unpromptedGiveUpMs;
    const now = timers.now();
    for (const item of [...waiting]) {
      if (item.line.unprompted && !item.line.closing && now - item.queuedAt >= giveUpMs) drop(item);
    }
    dropStaleUnprompted();
    trackWordless(now);
    // A reply goes before an unprompted line, also one older than it that may play now: the
    // candidate's turn is answered first, and the unprompted line keeps its own gate.
    const next = playing || !core.live()
      ? undefined
      : waiting.find((item) => !item.line.unprompted && mayPlay(item, now)) ?? waiting.find((item) => mayPlay(item, now));
    if (next) {
      waiting.splice(waiting.indexOf(next), 1);
      play(next).catch((err: unknown) => { console.warn('[session] could not play a line', err); });
    }
    poll();
  }

  function shutdown(): void {
    closed = true;
    for (const wake of afterPlay.splice(0)) wake();
    stopPoll?.();
    stopPoll = null;
    for (const item of waiting.splice(0)) item.done('dropped');
  }

  return {
    push(line) {
      if (closed || !core.live()) return Promise.resolve('dropped');
      return new Promise<Outcome>((done) => {
        waiting.push({ line, queuedAt: timers.now(), done, wordlessMs: 0, wordlessSince: null });
        pump();
      });
    },
    turnOpened() {
      // A VAD open has no words yet: the poll drops unprompted lines when the first word comes.
      openedAt = timers.now();
      sawOpened = false;
      pump();
    },
    dropWaiting() {
      // Unprompted lines are not replies: they wait for the quiet after this turn (or are dropped
      // by the next turn opening, or by the give-up time).
      const events: Extract<PolicyEvent, { kind: 'spoken' }>[] = [];
      for (const item of [...waiting]) {
        if (item.line.protect || item.line.unprompted || item.line.closing) continue;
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
    afterPlaying(maxMs) {
      if (playing === null || closed) return Promise.resolve();
      return new Promise<void>((resolve) => {
        let stop: (() => void) | null = null;
        const wake = () => {
          stop?.();
          resolve();
        };
        afterPlay.push(wake);
        stop = timers.after(maxMs, () => {
          afterPlay = afterPlay.filter((w) => w !== wake);
          resolve();
        });
      });
    },
    get idle() {
      return waiting.length === 0 && playing === null;
    },
    shutdown,
  };
}
