// v0.3: the interviewer's lines on their way out. A line plays only when the floor allows it, and
// every line ends in exactly one 'spoken' event: 'played', 'interrupted' (cut off while playing) or
// 'dropped' (never started). Rules (docs/briefs/iter2/session.md, Ordering 4):
// - an unprompted line (Decision.unprompted) needs no open turn and routing.floor.unpromptedQuietMs
//   of quiet; a turn with words opening first, or unpromptedGiveUpMs passing, drops it;
// - any other line waits while a candidate turn is open or a closed one is still in the pipeline;
//   when that turn turns out to be filler it plays, when it is a real turn it is dropped before
//   that turn's brief (dropWaiting);
// - a turn the VAD opened that has no words yet (a cough, a click) holds a reply for
//   WORDLESS_HOLD_MS of quiet, at most WORDLESS_HOLD_CAP_MS in all, and drops nothing: it is most
//   often not speech at all, but voice still going on may be words the recogniser is late with
//   (N-m3);
// - the closing line waits for a turn with words that is open now, and like a reply for a turn
//   without words (N-m4); any turn after it is ended by it, so neither the pipeline nor dropWaiting
//   holds it back. An unprompted closing line (the clock ran out) also waits for the quiet, but
//   never past unpromptedGiveUpMs and is never dropped. When the candidate cuts it off, the
//   interview ends only once their turn has closed and been handed on (bounded), so their words
//   reach the transcript whole;
// - an unprompted line also waits while a closed turn is being decided (its reply may be on the way);
// - a line already playing is never dropped by the gate; a yielding line (a reply to an
//   explanation, a "Go on.") that the candidate talks into within the onset window ends as
//   'dropped' (wave 7, decision 3), and a waiting "Go on." is dropped by any newer line;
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
  /** Only recognised words cut it off, not a bare voice onset: the reply to typed text (review Major 2). */
  wordsOnly?: boolean;
  rate?: number;
  /** A replay of a line already in the transcript: no new transcript line. */
  replay?: boolean;
  /** The line that ends the interview: a turn opened after it does not hold or drop it. */
  closing?: boolean;
  /**
   * A reply to an explanation (wave 6, decision 4): it starts only after this much quiet since the
   * candidate's last voice, so a breath inside the explanation is not taken for its end. Voice that
   * resumes first opens a turn, and that turn drops it (dropWaiting).
   */
  quietMs?: number;
  /**
   * Wave 7, decision 3: a reply to an explanation or a "Go on." that the candidate talks into (or
   * stops) within the onset window ends as 'dropped', not 'interrupted': it was not said.
   */
  yields?: boolean;
  /** A "Go on." for a cut-off turn: any other line queued after it makes it stale (dropped). */
  goOn?: boolean;
}

export interface Outbox {
  /** Queues a line; resolves with how it ended. */
  push(line: OutLine): Promise<Outcome>;
  /**
   * A candidate turn opened at `atMs` (default now; its first voice can be before its first word):
   * unprompted lines that were waiting then are dropped once it has words.
   */
  turnOpened(atMs?: number): void;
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
  /**
   * The last line that ended was talked into and dropped (yields), and no turn has read this yet:
   * the next part continues what the candidate was saying. Clears the mark.
   */
  takeYielded(): boolean;
  /** When the last "Go on." for a cut-off turn ended (its rest counts from there), or null. */
  goOnEndedMs(): number | null;
  /** Nothing waiting and nothing playing. */
  readonly idle: boolean;
  /** Interview over: waiting lines end as 'dropped' without telling the policy. */
  shutdown(): void;
}

/** The open candidate turn, as the gate sees it. */
export type OpenTurn = 'none' | 'wordless' | 'words';

/** Quiet time a turn without words holds a reply that is ready (fixwave decision 3). */
export const WORDLESS_HOLD_MS = 1200;
/** Longest total time it holds one, voice or not: a noise must not hold the interviewer long. */
export const WORDLESS_HOLD_CAP_MS = 3000;
/** No voice for this long counts as quiet for the hold (speech has short gaps between syllables). */
const HOLD_QUIET_MS = 300;
/**
 * Longest wait for a reply's own quiet (OutLine.quietMs): voice with no words (a room) must not hold
 * the reply for ever; after this the usual gate alone decides.
 */
export const QUIET_WAIT_CAP_MS = 10_000;
/**
 * Quiet after a "Go on." before any other line (wave-7 session review M2): the candidate was just
 * invited to go on and may think a few seconds first. The quiet before the "Go on." does not count.
 */
export const GO_ON_REST_MS = 4500;
/** Longest wait, after the candidate cut off the closing line, for their turn before the end. */
export const CLOSING_TURN_WAIT_MS = 20_000;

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
  /** The part of it with no voice going on. */
  wordlessQuietMs: number;
  /** When the hold was last counted while a turn without words holds it, or null. */
  wordlessAt: number | null;
}

const POLL_MS = 100;

export function createOutbox(core: SessionCore, voice: Voice, deps: OutboxDeps): Outbox {
  const { timers, store } = core;
  const waiting: Waiting[] = [];
  let playing: Waiting | null = null;
  let stopPoll: (() => void) | null = null;
  let closed = false;
  /** The closing line has been said: nothing else starts. */
  let ending = false;
  let afterPlay: (() => void)[] = [];
  /** When the current candidate turn opened, until it has words (or ends without any). */
  let openedAt: number | null = null;
  /** The gate has seen that turn open or in the pipeline (a typed turn is never seen open). */
  let sawOpened = false;
  /** A yielding line was talked into since the last takeYielded(). */
  let yielded = false;
  /** When a "Go on." last ended; `goOnRest` holds other lines until the next real turn is briefed. */
  let goOnEndedAt: number | null = null;
  let goOnRest = false;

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

  /** A turn without words has held this line long enough. */
  function wordlessHeldEnough(item: Waiting): boolean {
    return item.wordlessQuietMs >= WORDLESS_HOLD_MS || item.wordlessMs >= WORDLESS_HOLD_CAP_MS;
  }

  function mayPlay(item: Waiting, now: number): boolean {
    const turn = deps.openTurn();
    const floor = core.deps.routing().floor;
    if (item.line.closing) {
      if (turn === 'words' || (turn === 'wordless' && !wordlessHeldEnough(item))) return false;
      return !item.line.unprompted || deps.quietMs() >= floor.unpromptedQuietMs || now - item.queuedAt >= floor.unpromptedGiveUpMs;
    }
    if (goOnRest && goOnEndedAt !== null && now - goOnEndedAt < GO_ON_REST_MS && now - item.queuedAt < QUIET_WAIT_CAP_MS) return false;
    if (item.line.unprompted) {
      return turn === 'none' && !deps.inPipeline() && deps.deciding?.() !== true && deps.quietMs() >= floor.unpromptedQuietMs;
    }
    if (deps.inPipeline() || turn === 'words') return false;
    const wanted = item.line.quietMs ?? 0;
    if (wanted > 0 && deps.quietMs() < wanted && now - item.queuedAt < QUIET_WAIT_CAP_MS) return false;
    return turn === 'none' || wordlessHeldEnough(item);
  }

  /** Counts the time each reply is held only by a turn without words. */
  function trackWordless(now: number): void {
    const wordless = deps.openTurn() === 'wordless' && !deps.inPipeline();
    const quiet = deps.quietMs() >= HOLD_QUIET_MS;
    for (const item of waiting) {
      if (!wordless) {
        item.wordlessAt = null;
        continue;
      }
      const spent = item.wordlessAt === null ? 0 : now - item.wordlessAt;
      item.wordlessMs += spent;
      if (quiet) item.wordlessQuietMs += spent;
      item.wordlessAt = now;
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
      localOnly: line.localOnly, protect: line.protect, ...(line.wordsOnly === true ? { wordsOnly: true } : {}),
      ...(line.rate !== undefined ? { rate: line.rate } : {}),
      ...(line.yields === true ? { yields: true } : {}),
    });
    if (line.closing) {
      // The interview ends with this line: a line still waiting (an unprompted one, or a reply to
      // a turn that closed while it played) would start before finish() runs a few microtasks
      // later. Cut off, it first waits for the candidate's turn: finish() stops the microphone,
      // and the rest of what they were saying would be lost (N-m4).
      ending = true;
      playing = null;
      if (result.interrupted) {
        // The policy hears of the cut first; the end (item.done → finish) waits for the turn,
        // whose brief no longer waits for this line.
        if (core.live()) deps.tell({ kind: 'spoken', at: core.secAt(timers.now()), move: line.move, line: line.text, outcome: 'interrupted' });
        for (const wake of afterPlay.splice(0)) wake();
        await candidateDone();
        item.done('interrupted');
      } else {
        tell(item, 'played');
      }
      shutdown();
      return;
    }
    playing = null;
    if (result.talkedInto === true) yielded = true;
    else if (line.goOn === true) {
      goOnEndedAt = timers.now();
      goOnRest = true;
    }
    tell(item, result.talkedInto === true ? 'dropped' : result.interrupted ? 'interrupted' : 'played');
    for (const wake of afterPlay.splice(0)) wake();
    pump();
  }

  /** Resolves once no candidate turn is open or in the pipeline, or after CLOSING_TURN_WAIT_MS. */
  async function candidateDone(): Promise<void> {
    const until = timers.now() + CLOSING_TURN_WAIT_MS;
    while (core.live() && timers.now() < until && (deps.openTurn() !== 'none' || deps.inPipeline())) {
      await timers.sleep(POLL_MS);
    }
  }

  function pump(): void {
    if (closed || ending || !core.alive()) return;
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
      : waiting.find((item) => !item.line.unprompted && mayPlay(item, now))
        // A reply waiting for its own quiet (decision 4) still goes first (N-m1).
        ?? (waiting.some((item) => !item.line.unprompted && !item.line.closing) ? undefined : waiting.find((item) => mayPlay(item, now)));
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
      // Something newer to say (the cut-off turn's own reply, a result): the "Go on." is stale.
      if (!line.protect) for (const item of waiting.filter((w) => w.line.goOn === true)) drop(item);
      return new Promise<Outcome>((done) => {
        waiting.push({ line, queuedAt: timers.now(), done, wordlessMs: 0, wordlessQuietMs: 0, wordlessAt: null });
        pump();
      });
    },
    turnOpened(atMs) {
      // A VAD open has no words yet: the poll drops unprompted lines when the first word comes,
      // but only those that were waiting when the voice began (turns-review m3).
      openedAt = Math.min(atMs ?? timers.now(), timers.now());
      sawOpened = false;
      pump();
    },
    dropWaiting() {
      // Unprompted lines are not replies: they wait for the quiet after this turn (or are dropped
      // by the next turn opening, or by the give-up time).
      const events: Extract<PolicyEvent, { kind: 'spoken' }>[] = [];
      goOnRest = false;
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
    takeYielded() {
      const was = yielded;
      yielded = false;
      return was;
    },
    goOnEndedMs: () => goOnEndedAt,
    get idle() {
      return waiting.length === 0 && playing === null;
    },
    shutdown,
  };
}
