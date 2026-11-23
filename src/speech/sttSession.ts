// One SpeechRecognition session of the always-on English input: how it is configured, what is
// remembered about it, and the timing rules for restarting it.

import type { MicState } from '@/contracts';
import type { Timers } from './env';
import { applyPhrases } from './phrases';

export const LANG = 'en-US';
/** A session that survives this long without an error proves the recogniser works again. */
export const HEALTHY_MS = 1500;
/** How long to wait for `end` after abort() before letting go of the session. */
export const END_WAIT_MS = 400;
const ERROR_AFTER_FAILURES = 3;
const BACKOFF_MS = [300, 600, 1200, 2400, 5000] as const;
/** A session that ends this soon is not restarted on the spot, so a recogniser that keeps giving up cannot spin. */
export const QUICK_END_MS = 300;
const QUICK_RESTART_MS = 250;
/** start() resolves by then even if the permission prompt is still open. */
export const START_SETTLE_MS = 8000;
/**
 * After the microphone was allowed, a recogniser that had been waiting for the prompt gets this
 * long to start before it is replaced. Generous: the on-device recogniser loads its model first.
 */
export const GRANT_WAIT_MS = 2500;

export interface Session {
  rec: SpeechRecognition;
  /** Aborted by us (pause, stop, stall): whatever it reports from now on is ignored. */
  dead: boolean;
  startedAt: number | null;
  gotResult: boolean;
  /** Chrome ended the session because nobody spoke: it listened, so it works. */
  noSpeech: boolean;
  error: SpeechRecognitionErrorCode | null;
  healthTimer: unknown;
  endTimer: unknown;
  /** Runs out when the microphone was allowed but this session still has not started. */
  grantTimer: unknown;
}

/** What the input reports, most decisive fact first. */
export function micState(facts: {
  supported: boolean;
  /** The microphone was refused. */
  blocked: boolean;
  /** start() was called and stop() was not. */
  wanted: boolean;
  paused: boolean;
  /** Sessions in a row that ended without proving the recogniser works. */
  failures: number;
  /** A session of this start() has listened. Until then the permission prompt may still be open. */
  everStarted: boolean;
}): MicState {
  if (!facts.supported) return 'unsupported';
  if (facts.blocked) return 'denied';
  if (!facts.wanted) return 'off';
  if (facts.paused) return 'paused';
  if (facts.failures >= ERROR_AFTER_FAILURES) return 'error';
  return facts.everStarted ? 'listening' : 'starting';
}

/** abort() that tolerates a recogniser that never started: its `end` will not come, and the caller's wait handles that. */
export function abortQuietly(rec: SpeechRecognition): void {
  try {
    rec.abort();
  } catch {
    // Nothing to abort.
  }
}

/** How long to wait before the next session opens; 0 = open it now. */
export function restartDelay(failures: number, endedQuickly: boolean): number {
  if (failures === 0) return endedQuickly ? QUICK_RESTART_MS : 0;
  return BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1] ?? 5000;
}

/** A configured recogniser that has not been started. Throws when Chrome cannot create one. */
export function createSession(Ctor: SpeechRecognitionStatic, local: boolean, phrases: readonly string[]): Session {
  const rec = new Ctor();
  rec.lang = LANG;
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  // Never set when Chrome did not confirm the pack: `false` keeps the browser's own default.
  if (local) rec.processLocally = true;
  // Contextual biasing only exists for on-device recognition.
  if (local) applyPhrases(rec, phrases);
  return {
    rec, dead: false, startedAt: null, gotResult: false, noSpeech: false, error: null,
    healthTimer: null, endTimer: null, grantTimer: null,
  };
}

/**
 * Hands the finals of a result event to `onFinal`, in order, and returns the interim words that
 * follow them (Chrome splits the unstable tail of a guess into a result of its own). Stops early
 * and returns null when `onFinal` answers false: the session was closed from inside the event.
 */
export function readResults(
  ev: SpeechRecognitionEvent,
  onFinal: (text: string, confidence: number) => boolean,
): string | null {
  let interim = '';
  for (let i = ev.resultIndex; i < ev.results.length; i++) {
    const result = ev.results[i];
    const best = result?.[0];
    if (!result || !best) continue;
    if (!result.isFinal) interim += ` ${best.transcript}`;
    else if (!onFinal(best.transcript, best.confidence)) return null;
  }
  return interim;
}

/** Cancels the session's timers. */
export function clearSessionTimers(sess: Session, timers: Timers): void {
  if (sess.healthTimer !== null) { timers.clearTimeout(sess.healthTimer); sess.healthTimer = null; }
  if (sess.grantTimer !== null) { timers.clearTimeout(sess.grantTimer); sess.grantTimer = null; }
  if (sess.endTimer !== null) { timers.clearTimeout(sess.endTimer); sess.endTimer = null; }
}

/** Cancels the session's timers and detaches it from its recogniser: nothing it reports is heard any more. */
export function releaseSession(sess: Session, timers: Timers): void {
  clearSessionTimers(sess, timers);
  sess.rec.onstart = null;
  sess.rec.onresult = null;
  sess.rec.onerror = null;
  sess.rec.onend = null;
}
