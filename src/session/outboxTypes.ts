// The outbox as the rest of the session sees it (split out of outbox.ts in wave 8).

import type { AiSource, InterviewerMove, PolicyEvent } from '@/contracts';

export type Outcome = 'played' | 'interrupted' | 'dropped';

export interface OutLine {
  move: InterviewerMove;
  text: string;
  words: 'bank' | 'brain';
  source: AiSource | 'bank';
  latencyMs: number | null;
  hintLevel: number | null;
  unprompted: boolean;
  /** It is never dropped or taken back (the opening). */
  protect: boolean;
  /** The line that ends the interview: a turn opened after it does not hold or drop it. */
  closing?: boolean;
  /**
   * A reply to an explanation (wave 6, decision 4): it starts only after this much quiet since the
   * candidate's last voice, so a breath inside the explanation is not taken for its end. Voice that
   * resumes first opens a turn, and that turn drops it (dropWaiting).
   */
  quietMs?: number;
  /**
   * Wave 7, decision 3: a reply to an explanation that the candidate was talking into when it
   * ended counts as 'dropped', not 'played': it was not heard.
   */
  yields?: boolean;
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
  /**
   * Lead (retest 2 replay): lines of this move that have not started are taken back without a
   * 'spoken' event (their push resolves 'dropped'): a newer line of the same move replaces them, and
   * the policy already moved on. Returns how many were taken back.
   */
  withdraw(move: InterviewerMove): number;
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
  /** Nothing waiting and nothing playing. */
  readonly idle: boolean;
  /** Interview over: waiting lines end as 'dropped' without telling the policy. */
  shutdown(): void;
}

/** The open candidate turn, as the gate sees it. */
export type OpenTurn = 'none' | 'wordless' | 'words';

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
