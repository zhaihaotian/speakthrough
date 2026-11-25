// v0.3: the hearing side of one open turn (split out of turns.ts). One clip rule for the
// speculative attempt and the close: from the turn's start to the later of the last voice and the
// last word, Chinese holds left out. One staleness rule: voice after the clip, or different words.

import type { SessionCore } from './core';
import type { Heard, Hearing, HearingAttempt, HearingRange } from './hearing';
import { isFillerOnly, joinText, wordsDiffer } from './turnText';

export interface OpenTurn {
  lineId: string;
  segments: string[];
  interim: string;
  openedMs: number;
  startMs: number;
  lastTextMs: number;
  /** Silence is never counted from before this (set at the end of a Chinese hold). */
  anchorMs: number;
  attempt: HearingAttempt | null;
  /** The draft when `attempt` started: different words since make it stale. */
  attemptDraft: string;
  /** What `attempt` heard, once it settled (undefined while it runs). */
  attemptHeard: Heard | null | undefined;
  lastSpecStartMs: number | null;
  /** Chinese holds inside this turn: never heard as part of it. */
  holds: { fromMs: number; toMs: number }[];
  /** routing.hearing.deadlineMs as last read (null before the first poll: the pipeline hears then). */
  deadlineMs: number | null;
  /** hooks.opened ran: the turn has had words (a VAD open waits for them). */
  announced: boolean;
  /** The silence as of the last poll since the turn has words, and the longest one that ended (wave 8, decision 6). */
  pauseNowMs: number;
  longestPauseMs: number;
}

export const draftOf = (o: OpenTurn): string => joinText([...o.segments, o.interim]);

export interface TurnAudio {
  /** Starts a speculative attempt on the audio so far. */
  speculate(o: OpenTurn, voiced: number): void;
  /** Aborts the attempt if it no longer matches the turn (or always, with `force`). */
  dropStale(o: OpenTurn, voiced: number, force?: boolean): void;
  /** The attempt the close hands to the pipeline: the speculative one if it still matches, else a new one. */
  atClose(o: OpenTurn, voiced: number, now: number): HearingAttempt | null;
}

export function createTurnAudio(core: SessionCore, hearing: Hearing): TurnAudio {
  const { deps, timers } = core;

  function rangeOf(o: OpenTurn, voiced: number): HearingRange {
    return { fromMs: o.startMs, toMs: Math.max(voiced, o.lastTextMs, o.startMs), voiceMs: voiced, gaps: o.holds, draft: draftOf(o) };
  }

  function stale(o: OpenTurn, voiced: number): boolean {
    return o.attempt !== null && (voiced > o.attempt.voiceMs || wordsDiffer(draftOf(o), o.attemptDraft));
  }

  function drop(o: OpenTurn): void {
    o.attempt?.abort();
    o.attempt = null;
    // An attempt aborted as stale did not hear this audio: the next one gets the whole budget.
    o.lastSpecStartMs = null;
  }

  /**
   * The close runs inside Ask and typing: a hearing that cannot start must not throw there. Its
   * failure reaches the pipeline instead, which gives the floor back.
   */
  function startOrFail(range: HearingRange, deadlineMs: number): HearingAttempt {
    try {
      return hearing.start(range, { speculative: false, deadlineMs });
    } catch (err) {
      const result = Promise.reject(err instanceof Error ? err : new Error(String(err)));
      result.catch(() => {});
      return { voiceMs: range.voiceMs, startedMs: timers.now(), speculative: false, result, settled: true, abort() {} };
    }
  }

  return {
    speculate(o, voiced) {
      const attempt = hearing.start(rangeOf(o, voiced), { speculative: true, deadlineMs: deps.routing().hearing.deadlineMs });
      o.lastSpecStartMs = timers.now();
      o.attempt = attempt;
      o.attemptDraft = draftOf(o);
      o.attemptHeard = undefined;
      void attempt.result.then((heard) => {
        if (o.attempt === attempt) o.attemptHeard = heard;
      });
    },
    dropStale(o, voiced, force = false) {
      if (o.attempt && (force || stale(o, voiced))) drop(o);
    },
    atClose(o, voiced, now) {
      // A speculative answer is used only for the very audio and words it heard.
      if (o.attempt && !stale(o, voiced)) return o.attempt;
      if (o.attempt) drop(o);
      // Filler is discarded whatever hearing would say.
      const spoken = draftOf(o);
      if (o.deadlineMs === null || !hearing.enabled() || isFillerOnly(spoken)) return null;
      const left = o.deadlineMs - (o.lastSpecStartMs === null ? 0 : Math.max(0, now - o.lastSpecStartMs));
      return left > 0 ? startOrFail(rangeOf(o, voiced), left) : null;
    },
  };
}
