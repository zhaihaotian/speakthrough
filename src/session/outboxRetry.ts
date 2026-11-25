// Wave 8, decision 5: a line stopped by a sound that was not speech is said again. With headphones a
// voice onset stops a line before any word is recognised (the candidate is usually starting to
// talk). Often it was a cough, a breath or the keyboard: the candidate then never hears the line.
// So the outbox waits to see what follows the stop:
// - recognised words (a turn with words opens), typed text (a turn reaches the pipeline), or the end
//   of the interview: the line stays stopped, as before;
// - nothing within ONSET_WORDS_WAIT_MS, and the voice has gone quiet: the line is said again from its
//   start, once, and this time only recognised words can stop it.
// The caller tells the policy one outcome for the line: the second playing's, or the stop's.

import { BARGE_IN_NOTE } from './voice';
import type { SpeakOptions, SpeakOutcome, Voice } from './voiceTypes';
import type { Timers } from './timers';
import type { OpenTurn } from './outboxTypes';

/** Words must follow a bare onset within this long, or the line is said again. */
export const ONSET_WORDS_WAIT_MS = 2500;
/**
 * The second playing starts only after this much quiet: voice still going on may be words the
 * recogniser is late with, and a line is never said again into the candidate's voice.
 */
export const RETRY_QUIET_MS = 500;
/** Voice with no words this long after the stop is the room: the line is said again anyway (words can still stop it). */
export const RETRY_CAP_MS = 6000;
const POLL_MS = 100;

export interface RetryDeps {
  timers: Pick<Timers, 'now' | 'sleep'>;
  /** The interview goes on and the outbox is open. */
  live(): boolean;
  openTurn(): OpenTurn;
  inPipeline(): boolean;
  /** Milliseconds since the candidate last made a sound or a word changed. */
  quietMs(): number;
  addNote(text: string): void;
}

/** What follows a bare onset stop: words, something else that ends the line, or nothing (say it again). */
async function afterStop(stoppedAt: number, deps: RetryDeps): Promise<'words' | 'stays' | 'again'> {
  for (;;) {
    if (!deps.live()) return 'stays';
    if (deps.openTurn() === 'words') return 'words';
    // Typed text (or a turn heard from voice with no recognised word): the candidate took the floor.
    if (deps.inPipeline()) return 'stays';
    const waited = deps.timers.now() - stoppedAt;
    if (waited >= ONSET_WORDS_WAIT_MS && (deps.quietMs() >= RETRY_QUIET_MS || waited >= RETRY_CAP_MS)) return 'again';
    await deps.timers.sleep(POLL_MS);
  }
}

/**
 * Speaks a line through `voice`; a line a bare onset stopped is said again when no words follow.
 * Resolves with the outcome that counts for the line.
 */
export async function speakThrough(voice: Voice, text: string, opts: SpeakOptions, deps: RetryDeps): Promise<SpeakOutcome> {
  const first = await voice.speak(text, { ...opts, retryOnset: true });
  if (first.onsetStopAt === undefined) return first;
  const next = await afterStop(first.onsetStopAt, deps);
  const stopped: SpeakOutcome = first.talkedInto === true ? { interrupted: true, talkedInto: true } : { interrupted: true };
  if (next === 'words') {
    // The candidate took the floor: they are told why the voice stopped, unless the line counts as
    // not said (talked into, m6).
    if (first.talkedInto !== true) deps.addNote(BARGE_IN_NOTE);
    return stopped;
  }
  if (next === 'stays') return stopped;
  // Said again from its start, once; a voice with no words cannot stop it now.
  return voice.speak(text, { ...opts, wordsOnly: true });
}
