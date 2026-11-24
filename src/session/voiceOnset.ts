// The candidate's voice starting just after a line began (split out of voice.ts). With headphones
// it stops the line (wave 6, decision 4). A line that yields (a reply to an explanation, a "Go on.":
// wave 7, decision 3) is also marked as talked into: the candidate was going on with what they were
// saying, so the line counts as not said. Without headphones the speech layer hears nothing while
// a line plays (its VAD is gated), so there the mark comes from voice that is already going on when
// the gate reopens (gateOnset).

import type { Timers } from './timers';

/**
 * Voice that starts this soon after a line began and lasts VOICE_BARGE_MIN_MS stops the line
 * (headphones), words or not: the candidate was still talking when the interviewer began, and the
 * recogniser needs seconds for three words.
 */
export const VOICE_BARGE_WINDOW_MS = 1500;
export const VOICE_BARGE_MIN_MS = 300;
/** A voiced frame this recent counts as voice still going on. */
const STILL_VOICED_MS = 100;

/** The part of a playing line the onset rule reads and marks. */
export interface OnsetLine {
  protect: boolean;
  wordsOnly: boolean;
  yields: boolean;
  /** Set when the candidate talked into it within VOICE_BARGE_WINDOW_MS of its start. */
  talkedInto: boolean;
}

export interface OnsetDeps {
  timers: Pick<Timers, 'now' | 'after'>;
  playing(): OnsetLine | null;
  lineStartMs(): number;
  headphones(): boolean;
  live(): boolean;
  voicedAt(): number;
  bargeIn(): void;
}

/** True when `line` began within the window: words heard now talk into it. */
export function withinWindow(deps: Pick<OnsetDeps, 'timers' | 'lineStartMs'>): boolean {
  return deps.timers.now() - deps.lineStartMs() <= VOICE_BARGE_WINDOW_MS;
}

/**
 * A voice onset. Only an onset after the line began counts: voice that was already going on is the
 * room (a TV, a person), and it would cut every reply (wave-6 review Major 2).
 */
export function watchOnset(deps: OnsetDeps): void {
  const mine = deps.playing();
  const onset = deps.timers.now();
  if (!mine || mine.protect || mine.wordsOnly || !withinWindow(deps)) return;
  // Without headphones an onset during the line is the loudspeaker (the gate failed to close).
  if (!deps.headphones()) return;
  deps.timers.after(VOICE_BARGE_MIN_MS, () => {
    if (deps.playing() !== mine || !deps.live()) return;
    if (deps.voicedAt() < onset + VOICE_BARGE_MIN_MS - STILL_VOICED_MS) return;
    if (mine.yields) mine.talkedInto = true;
    if (deps.headphones()) deps.bargeIn();
  });
}

/**
 * Without headphones: the gate reopened at `releasedAt`, and voice is reported this soon after it.
 * The VAD needs about 100 ms of voiced frames to report an onset, so voice that was going on under
 * the line shows up within this; an answer started after the line ended mostly comes later.
 */
export const GATE_ONSET_MS = 300;

/**
 * The candidate was talking when a yielding line ended on a gated microphone: an onset came within
 * GATE_ONSET_MS of the gate reopening, and the voice is still going on (a cough is over by then).
 * The line played over them; it counts as talked into (wave-7 session review M1).
 */
export function gateOnset(onsetAt: number, releasedAt: number, voicedAt: number, now: number): boolean {
  return onsetAt >= releasedAt && onsetAt - releasedAt <= GATE_ONSET_MS && voicedAt >= now - STILL_VOICED_MS;
}
