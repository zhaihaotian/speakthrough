// Wave 9, decision 6: a long turn is heard whole. A turn longer than routing.hearing.maxClipMs is
// heard in consecutive clips of at most that long: each clip goes to hearing as soon as it is
// complete, in the background, while the candidate goes on talking (voice after it cannot make it
// stale: its audio is fixed). A clip is cut at the latest pause in its second half, else where it
// would pass the cap. Wave 10 (review minor 6): with no pause there, at the latest short gap between
// words (GAP_MS of no voice) in the second half, so a word is not cut in two; only with neither
// is it cut at the cap itself. The close hears only what came after the last clip, so it waits for that
// tail alone. The turn's text is the clips' texts and the tail's, in order; a part that missed
// gives the draft of its own span only (the draft's words up to the cut belong to the clip).
//
// Before: the whole turn was heard at the close (or speculatively) in pieces, one after another
// within one deadline, so the second piece of a 43 s turn had almost no time left and the tail fell
// back to the draft.

import type { SessionCore } from './core';
import { joinHeard } from './hearing';
import type { Heard, Hearing, HearingAttempt, HearingRange } from './hearing';

/** Voice quiet this long inside a turn marks a pause, a clean place to cut a clip. */
export const CLIP_PAUSE_MS = 250;
/** Voice quiet this long (one poll) is a gap between words: a cut there splits no word. */
export const GAP_MS = 100;

export interface TurnClip {
  fromMs: number;
  toMs: number;
  /** The draft's words for this clip's span (what it falls back to when it misses). */
  draft: string;
  attempt: HearingAttempt;
}

/** The clip fields of an open turn (see OpenTurn in turnAudio.ts). */
export interface ClipFields {
  startMs: number;
  lastTextMs: number;
  holds: { fromMs: number; toMs: number }[];
  /** Clips already sent to hearing, in order. */
  clips: TurnClip[];
  /** Where the latest pause since the last cut lets a clip end cleanly; null when none was seen. */
  pauseCutMs: number | null;
  /** How many words the draft had during that pause (the words said before it). */
  pauseWords: number;
  /** The latest short gap between words since the last cut (wave 10), and the draft's words then. */
  gapCutMs: number | null;
  gapWords: number;
  /** How many of the draft's words the clips already hold. */
  cutWords: number;
}

const wordsOf = (text: string): string[] => text.trim().split(/\s+/).filter(Boolean);

export function createTurnClips(core: SessionCore, hearing: Hearing) {
  const { deps, timers } = core;

  /** Where the next clip (or the tail) starts: the last clip's end, else the turn's padded start. */
  function nextFromMs(o: ClipFields): number {
    return o.clips.at(-1)?.toMs ?? o.startMs - deps.routing().hearing.padMs;
  }

  /** The last moment of the turn that has sound: the VAD's last voice, else the last word. */
  function heardToMs(o: ClipFields, voiced: number): number {
    return voiced > o.startMs ? voiced : o.lastTextMs;
  }

  return {
    /** Remembers a pause in the voice (one poll of an open turn with words). */
    notePause(o: ClipFields, voiced: number, now: number, draft: string): void {
      if (voiced <= o.startMs || now - voiced < GAP_MS) return;
      const cut = Math.min(now, voiced + deps.routing().hearing.padMs);
      o.gapCutMs = cut;
      o.gapWords = wordsOf(draft).length;
      if (now - voiced < CLIP_PAUSE_MS) return;
      o.pauseCutMs = cut;
      // Taken on every poll of the pause: the recogniser's words for the speech before it come late.
      o.pauseWords = wordsOf(draft).length;
    },

    /**
     * Cuts the next clip and sends it to hearing when the audio since the last cut would pass
     * maxClipMs by the next poll (`pollMs`), padding after the turn's end included. True when a
     * clip was cut: a speculative attempt over the same audio is then stale.
     */
    cutIfDue(o: ClipFields, draft: string, now: number, pollMs: number): boolean {
      const { maxClipMs, padMs, deadlineMs } = deps.routing().hearing;
      const from = nextFromMs(o);
      if (!hearing.enabled() || now + padMs + pollMs < from + maxClipMs) return false;
      const usable = (at: number | null): at is number => at !== null && at >= from + maxClipMs / 2 && at <= now;
      const place = usable(o.pauseCutMs) ? { at: o.pauseCutMs, words: o.pauseWords }
        : usable(o.gapCutMs) ? { at: o.gapCutMs, words: o.gapWords } : null;
      const to = place ? place.at : now;
      const words = wordsOf(draft);
      const upTo = place ? Math.min(words.length, Math.max(o.cutWords, place.words)) : words.length;
      const clipDraft = words.slice(o.cutWords, upTo).join(' ');
      o.cutWords = upTo;
      o.pauseCutMs = null;
      o.gapCutMs = null;
      const range: HearingRange = {
        fromMs: from, toMs: to, voiceMs: to, gaps: o.holds, draft: clipDraft, padBefore: false, padAfter: false,
      };
      o.clips.push({ fromMs: from, toMs: to, draft: clipDraft, attempt: hearing.start(range, { speculative: false, deadlineMs }) });
      return true;
    },

    /** The range still to hear after the clips (the whole turn when there are none), or null when it has no sound. */
    tailRange(o: ClipFields, voiced: number, draft: string): HearingRange | null {
      const last = o.clips.at(-1);
      const toMs = Math.max(voiced, o.lastTextMs, o.startMs);
      if (!last) return { fromMs: o.startMs, toMs, voiceMs: voiced, gaps: o.holds, draft };
      if (heardToMs(o, voiced) <= last.toMs) return null;
      return {
        fromMs: last.toMs, toMs, voiceMs: voiced, gaps: o.holds, draft: wordsOf(draft).slice(o.cutWords).join(' '), padBefore: false,
      };
    },

    /**
     * The attempt the close hands to the pipeline for a turn with clips: the clips and the tail
     * (`tail`, null when it has no attempt), joined in order. A tail with sound but no attempt
     * missed: its draft stands for it.
     */
    joined(o: ClipFields, tail: HearingAttempt | null, voiced: number, draft: string): HearingAttempt {
      const clips = [...o.clips];
      const tailDraft = wordsOf(draft).slice(o.cutWords).join(' ');
      const last = clips.at(-1);
      const hasTail = tail !== null || (last !== undefined && heardToMs(o, voiced) > last.toMs && tailDraft !== '');
      const parts: Promise<Heard | null>[] = clips.map((c) => c.attempt.result);
      const drafts = clips.map((c) => c.draft);
      if (hasTail) {
        parts.push(tail ? tail.result : Promise.resolve(null));
        drafts.push(tailDraft);
      }
      let settled = false;
      const result = Promise.all(parts).then((heard) => {
        settled = true;
        return joinHeard(heard, drafts);
      });
      return {
        voiceMs: tail?.voiceMs ?? voiced,
        startedMs: timers.now(),
        speculative: false,
        result,
        get settled() {
          return settled;
        },
        abort() {
          for (const c of clips) c.attempt.abort();
          tail?.abort();
        },
      };
    },

    /** Stops every clip still being heard (the turn's audio will not be used). */
    abortAll(o: ClipFields): void {
      for (const c of o.clips) c.attempt.abort();
    },
  };
}

export type TurnClips = ReturnType<typeof createTurnClips>;
