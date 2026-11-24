// v0.3: a turn that has voice but no word yet (split out of turns.ts). Most are not the candidate:
// a cough, a click, the loudspeaker, the room. Rules (fixwave decision 3, wave 5 decision 2):
// - it closes after WORDLESS_CLOSE_MS of quiet and is discarded;
// - only while the interviewer's question is pending, and with 0.3-3 s of voice, is it heard first
//   (a short answer the recogniser missed); otherwise no model is asked;
// - voice with no word for WORDLESS_MAX_MS is discarded, and the next voice starts fresh;
// - a first word that comes late starts the turn there, so the clip holds the candidate.

import type { SessionCore } from './core';
import type { Hearing } from './hearing';
import type { OpenTurn, TurnAudio } from './turnAudio';
import { isFillerOnly, wordsOf } from './turnText';
import type { Voice } from './voice';

/** The recogniser shows words about this long after they were said: a turn opened by words started earlier. */
export const RECOGNISER_LAG_MS = 500;
/**
 * A turn the VAD opened that has no words yet (a cough, a click, the loudspeaker's tail) closes
 * after this much quiet, and is discarded (fixwave decision 3).
 */
export const WORDLESS_CLOSE_MS = 1000;
/**
 * A wordless turn with this much voice, while the interviewer's question is pending, may be a short
 * answer the recogniser missed: it is heard first (wave 5, decision 2). Longer voice with no word
 * is not a missed "yes", shorter is a click: those are dropped without a model call.
 */
export const HEAR_WORDLESS_MIN_VOICE_MS = 300;
export const HEAR_WORDLESS_MAX_VOICE_MS = 3000;
/**
 * Voice with no word for this long is the room (a TV, people talking), not the candidate: the turn
 * is discarded and the next voice starts fresh (wave 5, decision 2). Otherwise it held the floor
 * until the 45 s cap and lent its start time to the candidate's next words.
 */
export const WORDLESS_MAX_MS = 6000;
/** The first word of a turn that was wordless longer than this starts the turn (minus the lag). */
export const LATE_WORD_MS = 2000;
/** Room before a late first word: the recogniser's lag varies with the word. */
const LATE_WORD_MARGIN_MS = 300;
/** About how long one spoken word takes, for a first result that arrives with several words. */
export const WORD_MS = 350;
/**
 * How long past WORDLESS_CLOSE_MS a wordless turn waits for its hearing before it is discarded
 * anyway: an open turn holds the interviewer's lines, and a noise must not hold them for long.
 */
export const WORDLESS_HEAR_WAIT_MS = 1200;
/** A question shown this long ago (its playback plus the policy's 20 s) still waits for its answer. */
export const ASKED_RECENTLY_SEC = 25;

export interface Wordless {
  /** One poll of an open turn with no words. `voiced`: the last voiced moment. */
  poll(o: OpenTurn, silence: number, voiced: number): void;
  /** The turn's first words arrived (before it is announced): `text` is what the recogniser shows. */
  firstWord(o: OpenTurn, text: string): void;
}

export function createWordless(core: SessionCore, parts: {
  voice: Voice;
  hearing: Hearing;
  audio: TurnAudio;
  close(): void;
  showDraft(o: OpenTurn): void;
}): Wordless {
  const { deps, timers } = core;
  const { voice, hearing, audio } = parts;

  function questionPending(): boolean {
    try {
      if (core.policy.view().pending !== null) return true;
    } catch {
      return false;
    }
    return askedJustNow();
  }

  /**
   * The interviewer's last line asked something (a question of the brain's own leaves nothing
   * pending in the policy: wave 6, decision 3) and was shown within ASKED_RECENTLY_SEC, with no
   * candidate line since: a short voice now may be its answer.
   */
  function askedJustNow(): boolean {
    const last = core.store.get().lines.findLast((l) => l.who !== 'system' && !(l.who === 'you' && l.open === true));
    return !!last && last.who === 'interviewer' && /\?["')\]]?\s*$/.test(last.text) && core.nowSec() - last.t <= ASKED_RECENTLY_SEC;
  }

  /** Audio with no words that hearing turns into the interviewer's own line is the loudspeaker. */
  function heardTheLine(text: string, o: OpenTurn): boolean {
    return voice.echoes(text) || voice.tailEcho(text, o.startMs);
  }

  return {
    poll(o, silence, voiced) {
      const routing = deps.routing();
      if (timers.now() - o.startMs >= WORDLESS_MAX_MS) {
        // Closed with no words, so it is discarded with no hearing; what it held is released.
        audio.dropStale(o, voiced, true);
        parts.close();
        return;
      }
      const voiceMs = voiced - o.startMs;
      const hearable = hearing.enabled() && questionPending()
        && voiceMs >= HEAR_WORDLESS_MIN_VOICE_MS && voiceMs <= HEAR_WORDLESS_MAX_VOICE_MS;
      if (hearable && !o.attempt && silence >= Math.min(routing.hearing.speculativeAfterMs, WORDLESS_CLOSE_MS)) audio.speculate(o, voiced);
      if (silence < WORDLESS_CLOSE_MS) return;
      if (o.attempt) {
        // Bounded: a hearing that has not answered by then is let go with the turn.
        if (o.attemptHeard === undefined && silence < WORDLESS_CLOSE_MS + WORDLESS_HEAR_WAIT_MS) return;
        const heard = o.attemptHeard;
        if (heard && !isFillerOnly(heard.text) && !heardTheLine(heard.text, o)) {
          o.segments.push(heard.text);
          o.attemptDraft = heard.text;
          parts.showDraft(o);
        }
      }
      parts.close();
    },
    firstWord(o, text) {
      // The voice before a late first word was most likely the room: the turn (and its clip)
      // starts at this word, minus the recogniser's lag. A first result that already holds several
      // words was said over the time those words take (session-review m1): back off by that too.
      if (o.announced) return;
      const said = wordsOf(text).length * WORD_MS;
      const at = timers.now() - RECOGNISER_LAG_MS - Math.max(LATE_WORD_MARGIN_MS, said);
      if (at - o.startMs <= LATE_WORD_MS) return;
      o.startMs = at;
      o.openedMs = Math.max(o.openedMs, at);
    },
  };
}
