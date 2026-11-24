// The interviewer's voice and turn-taking: speak a line, keep the microphone from hearing it
// (no headphones) or let the candidate cut it off (headphones), and hold unprompted lines until
// the candidate has stopped talking.

import type { SessionCore } from './core';
import { spokenText } from './spokenCode';
import { ECHO_RUN_WORDS, isTailOf, repeatsLine, wordsInSharedRuns, wordsOf } from './voiceEcho';
import type { SpeakOptions, SpeakOutcome, Voice, VoiceOptions } from './voiceTypes';

export type { SpeakOutcome, Voice, VoiceOptions };

export { spokenText, wordsInSharedRuns };

/** Longest time a line may wait for the candidate to go quiet before it is said anyway. */
const QUIET_CAP_MS = 12_000;
const QUIET_POLL_MS = 250;
/** An interim caption that has not changed for this long no longer counts as "still talking". */
const INTERIM_STALE_MS = 3000;
// Deadlock guard for playback: far longer than any voice needs for the line, so it only fires
// when speak() never settles. Then the queue moves on instead of freezing the interview.
const SPEAK_BASE_MS = 8000;
const SPEAK_MS_PER_CHAR = 120;
/**
 * Fewest words that count as the candidate taking the floor. One or two recognised words are a
 * cough, a filler or a noise the recogniser took for speech: cutting the interviewer off for
 * those loses the rest of the line (first seen on 2026-11-23: an opening that stopped mid-problem).
 */
export const BARGE_IN_MIN_WORDS = 3;
/**
 * With headphones, voice that starts this soon after a line began and lasts VOICE_BARGE_MIN_MS
 * stops the line, words or not (wave 6, decision 4): the candidate was still talking when the
 * interviewer began, and the recogniser needs seconds for three words.
 */
export const VOICE_BARGE_WINDOW_MS = 1500;
export const VOICE_BARGE_MIN_MS = 300;
/** A voiced frame this recent counts as voice still going on. */
const STILL_VOICED_MS = 100;
/**
 * The recogniser can deliver words it heard during a line for this long after the line ended.
 * Short on purpose: a candidate who repeats the problem back does not start within a second.
 */
const ECHO_TAIL_MS = 1500;
/**
 * The speech layer turns an interim that stopped changing into a final about 800 ms later, so the
 * echo of a line's last words can arrive as a final after the line ended. A final that repeats
 * the words already flagged as echo within this long after the line counts as echo too.
 */
const ECHO_PROMOTE_MS = 1500;
/**
 * A wordless turn heard into words this soon after a line ended may be the loudspeaker's tail
 * (no headphones: the microphone is open again right after the line).
 */
const TAIL_ECHO_MS = 2000;
/** Longest wait for the speaker's "is there a voice on this device?" (its own probe stops at 2 s). */
const DEVICE_VOICE_WAIT_MS = 3000;
/** Lines whose echo was heard before the session stops trusting "I'm wearing headphones". */
const ECHO_LINES_BEFORE_FALLBACK = 2;

export const BARGE_IN_NOTE = 'You started talking, so the interviewer stopped. Press ↻ Replay to hear that line again.';
export const ECHO_NOTE = "The microphone is hearing the interviewer's voice, so from now on it waits while the interviewer speaks. With headphones on it can stay open.";
/** Private mode on a browser whose only voices send the text to a speech service (wave 4, decision 2). */
export const TEXT_ONLY_NOTE = "This browser has no voice that runs on this device. In private mode, the interviewer's lines are shown as text only.";

export function createVoice(core: SessionCore, options: VoiceOptions = {}): Voice {
  const { deps, timers } = core;
  const echoTailMs = options.echoTailMs ?? ECHO_TAIL_MS;
  // The privacy rule for the interviewer's voice lives here and only here (CLAUDE.md rule 8,
  // fixwave decision 1). Private mode: every line, replays and prefetch included, stays on the
  // device. The other v0.3 modes: one cloud voice for the whole interview, whatever a line quotes.
  // The iteration-1 path keeps its per-line flag.
  const v3 = deps.interviewMode === 'hybrid' || deps.interviewMode === 'private';
  const deviceOnly = deps.interviewMode === 'private' && deps.cloudMode !== true;
  // A replay can start while a line is still playing, so playback is counted, not flagged.
  let active = 0;
  let heldForTts = false;
  let lastVoiceAt = Number.NEGATIVE_INFINITY;
  let interimOpen = false;
  /** "I'm wearing headphones", until the microphone proves otherwise (see noteEcho). */
  let headphones = deps.headphones === true;
  /** The line being spoken now. */
  let playing: { text: string; words: string[]; protect: boolean; wordsOnly: boolean } | null = null;
  /** The line that ended last, for words the recogniser delivers late. */
  let justPlayed: { text: string; words: string[]; endedAt: number; intoOpenMic: boolean } | null = null;
  /** When the last line started, spoken or shown as text only. */
  let lastLineStartMs = Number.NEGATIVE_INFINITY;
  /**
   * Private mode: the speaker's answer to "is there a voice on this device?", asked once per
   * interview (the speaker can wait up to 2 s for the voice list on every line: speech-review m1).
   */
  let deviceVoiceCheck: Promise<boolean> | null = null;
  let textOnly: boolean | null = null;
  /** When playback last stopped, for whatever reason. */
  let lastEndAt = Number.NEGATIVE_INFINITY;
  /**
   * The last interim flagged as echo, until the candidate's own words replace it. Kept when the
   * next line starts: the speech layer's late final of it can arrive while that line plays.
   */
  let echoInterim: string[] | null = null;
  const echoedLines = new Set<string>();
  /** Lines already handed to the voice, prefetched or spoken: not worth asking for again. */
  const requested = new Set<string>();

  function release(): void {
    if (!heldForTts) return;
    heldForTts = false;
    try {
      deps.speech.resume('tts');
    } catch (err) {
      console.warn('[session] could not resume the microphone', err);
    }
  }

  function begin(): void {
    active += 1;
    if (active > 1) return;
    // Without headphones the microphone would transcribe the interviewer's own voice.
    if (!headphones) {
      heldForTts = true;
      try {
        deps.speech.pause('tts');
      } catch (err) {
        heldForTts = false;
        console.warn('[session] could not pause the microphone', err);
      }
    }
    core.setMic({ speaking: true });
  }

  function end(audible: boolean): void {
    active -= 1;
    if (active > 0) return;
    if (audible) lastEndAt = timers.now();
    release();
    core.setMic({ speaking: false });
  }

  function stop(): void {
    try {
      deps.speaker.stop();
    } catch (err) {
      console.warn('[session] could not stop the voice', err);
    }
  }

  /** The words of the line the microphone could be hearing right now, or null. */
  function audibleWords(): string[] | null {
    if (playing) return playing.words;
    if (justPlayed && echoTailMs > 0 && timers.now() - justPlayed.endedAt <= echoTailMs) return justPlayed.words;
    return null;
  }

  function echoes(text: string): boolean {
    if (!headphones) return false;
    const heardWords = wordsOf(text);
    // One or two words cannot be told apart from the candidate's own "okay".
    if (heardWords.length < ECHO_RUN_WORDS) return false;
    const line = audibleWords();
    if (line && repeatsLine(heardWords, line)) return true;
    return promotesEcho(heardWords);
  }

  /** The speech layer's late final of words that were flagged as echo while the line played. */
  function promotesEcho(heardWords: string[]): boolean {
    if (!echoInterim || !justPlayed || timers.now() - justPlayed.endedAt > ECHO_PROMOTE_MS) return false;
    return repeatsLine(heardWords, echoInterim);
  }

  /**
   * The microphone heard the loudspeaker. Twice, on different lines, is no accident: the session
   * stops keeping the microphone open during playback, as if headphones had not been ticked.
   */
  function noteEcho(): void {
    if (!headphones) return;
    // A late echo of the line that just ended is the same line, not a second one.
    echoedLines.add(playing?.text ?? justPlayed?.text ?? '');
    if (echoedLines.size < ECHO_LINES_BEFORE_FALLBACK) return;
    headphones = false;
    if (active > 0 && !heldForTts) {
      heldForTts = true;
      try {
        deps.speech.pause('tts');
      } catch (err) {
        heldForTts = false;
        console.warn('[session] could not pause the microphone', err);
      }
    }
    core.store.patch({ headphones: false });
    core.addLine({ who: 'system', text: ECHO_NOTE });
  }

  function askDeviceVoice(): Promise<boolean> {
    if (deviceVoiceCheck) return deviceVoiceCheck;
    let check: Promise<boolean>;
    try {
      check = Promise.resolve(deps.speaker.deviceVoice());
    } catch (err) {
      check = Promise.reject(err);
    }
    // An answer that never comes is no voice: the lines are shown, and the interview goes on.
    deviceVoiceCheck = timers.withTimeout(check, DEVICE_VOICE_WAIT_MS).then((r) => {
      if (!r.ok && r.reason === 'error') console.warn('[session] could not list the voices', r.error);
      textOnly = !(r.ok && r.value === true);
      return !textOnly;
    });
    return deviceVoiceCheck;
  }

  /**
   * Will this line make no sound? Text-only private mode and a muted voice. Such a line pauses no
   * microphone and arms no echo rule (wave 5, decision 3): nobody can hear it, so nothing can echo.
   */
  function silent(): boolean | null {
    if (core.store.get().voiceMuted === true) return true;
    if (!deviceOnly) return false;
    return textOnly;
  }

  /** May this line go to the cloud voice? Decided here for every line, replays included. */
  function localOnlyFor(requestedLocal: boolean | undefined): boolean {
    if (deviceOnly || !deps.online()) return true;
    return v3 ? false : requestedLocal === true;
  }

  async function speak(raw: string, opts: SpeakOptions = {}): Promise<SpeakOutcome> {
    if (!core.alive()) return { interrupted: true };
    let interrupted = false;
    const rate = opts.rate ?? 1;
    const text = spokenText(raw);
    requested.add(text.trim());
    lastLineStartMs = timers.now();
    // Synchronous once the answer is known, so that playback starts in the same tick as before.
    const quiet = silent() ?? !(await askDeviceVoice());
    if (quiet) return { interrupted: false };
    if (!core.alive()) return { interrupted: true };
    begin();
    const mine = { text, words: wordsOf(text), protect: opts.protect === true, wordsOnly: opts.wordsOnly === true };
    let audible = true;
    playing = mine;
    try {
      const capMs = SPEAK_BASE_MS + (text.length * SPEAK_MS_PER_CHAR) / Math.min(1, Math.max(0.5, rate));
      const playback = Promise.resolve().then(() => deps.speaker.speak(text, {
        ...(rate !== 1 ? { rate } : {}),
        ...(localOnlyFor(opts.localOnly) ? { localOnly: true } : {}),
        // Wave 4, decision 2: in private mode even the browser's voice must run on the device.
        ...(deviceOnly ? { deviceOnly: true } : {}),
      }));
      const result = await timers.withTimeout(playback, capMs);
      // Cut off by barge-in or stop(): the line was not heard to its end.
      if (playing !== mine || (result.ok && result.value.interrupted === true)) interrupted = true;
      // A voice that played nothing (muted meanwhile, no voice after all) left nothing to echo.
      audible = !result.ok || result.value.voice !== 'none';
      if (result.ok) {
        if (result.value.voice === 'cloud') {
          core.memory.cloudVoiceLines += 1;
          core.noteCloudVoice();
        }
      } else if (result.reason === 'timeout') {
        stop();
        interrupted = true;
      } else if (result.reason === 'error') {
        // The line is already in the transcript; a silent voice must not stop the interview.
        console.warn('[session] the voice failed', result.error);
      }
    } finally {
      if (playing === mine) playing = null;
      if (audible) {
        justPlayed = { text: mine.text, words: mine.words, endedAt: timers.now(), intoOpenMic: !heldForTts };
      } else if (justPlayed?.text === mine.text) {
        justPlayed = null;
      }
      end(audible);
    }
    return { interrupted };
  }

  function speechVoicedAt(): number {
    try {
      return deps.speech.lastVoiceAt();
    } catch {
      return Number.NEGATIVE_INFINITY;
    }
  }

  function bargeIn(): void {
    playing = null;
    stop();
    core.addLine({ who: 'system', text: BARGE_IN_NOTE });
  }

  /**
   * Decision 4: a voice onset within VOICE_BARGE_WINDOW_MS of a line's start that goes on for
   * VOICE_BARGE_MIN_MS stops it (headphones). Only an onset after the line began counts: voice that
   * was already going on is the room (a TV, a person), and it would cut every reply (review Major 2).
   */
  function watchOnset(): void {
    const mine = playing;
    const onset = timers.now();
    if (!headphones || !mine || mine.protect || mine.wordsOnly || onset - lastLineStartMs > VOICE_BARGE_WINDOW_MS) return;
    timers.after(VOICE_BARGE_MIN_MS, () => {
      if (playing !== mine || !headphones || !core.live()) return;
      if (speechVoicedAt() >= onset + VOICE_BARGE_MIN_MS - STILL_VOICED_MS) bargeIn();
    });
  }

  function isQuiet(minQuietMs: number): boolean {
    const since = timers.now() - lastVoiceAt;
    if (interimOpen && since < INTERIM_STALE_MS) return false;
    return since >= minQuietMs;
  }

  async function waitForQuiet(minQuietMs: number): Promise<void> {
    const deadline = timers.now() + QUIET_CAP_MS;
    while (core.live() && !isQuiet(minQuietMs) && timers.now() < deadline) {
      await timers.sleep(QUIET_POLL_MS);
    }
  }

  function prefetch(texts: string[]): void {
    const status = core.store.get().status;
    if (!core.alive() || (status !== 'preparing' && status !== 'live')) return;
    // Muted or offline there is no cloud voice to fetch from; in private mode there is none at all.
    if (deviceOnly || core.store.get().voiceMuted || !deps.online()) return;
    const fresh: string[] = [];
    for (const raw of texts) {
      const text = spokenText(raw).trim();
      if (text === '' || requested.has(text)) continue;
      requested.add(text);
      fresh.push(text);
    }
    if (fresh.length === 0) return;
    try {
      deps.speaker.prefetch(fresh);
    } catch (err) {
      console.warn('[session] could not prefetch the voice', err);
    }
  }

  return {
    speak,
    stop,
    prefetch,
    get speaking() {
      return active > 0;
    },
    msSinceLine() {
      return active > 0 ? 0 : timers.now() - lastEndAt;
    },
    lastLineStartMs() {
      return lastLineStartMs;
    },
    tailEcho(text, atMs) {
      // Wave 5, decision 4: only a line whose sound played into an open microphone (headphones)
      // can leave a tail in it. Without headphones the microphone was paused for the whole line.
      if (!justPlayed || !justPlayed.intoOpenMic || atMs - justPlayed.endedAt > TAIL_ECHO_MS) return false;
      return isTailOf(wordsOf(text), justPlayed.words);
    },
    noteDeviceVoice() {
      if (!deviceOnly) return;
      void askDeviceVoice().then((has) => {
        if (!has && core.alive()) core.addLine({ who: 'system', text: TEXT_ONLY_NOTE });
      });
    },
    heard(kind, text = '') {
      if (kind === 'final') {
        interimOpen = false;
        if (echoes(text)) noteEcho();
        return;
      }
      if (kind === 'interim') {
        if (echoes(text)) {
          // The loudspeaker, not the candidate: it does not count as them talking.
          echoInterim = wordsOf(text);
          noteEcho();
          return;
        }
        interimOpen = text.trim() !== '';
        if (!interimOpen) return;
        echoInterim = null;
        // Barge-in: with headphones the microphone stays open, and a candidate who really starts
        // talking has the floor. A word or two is not that, and the opening is never cut.
        if (headphones && playing && !playing.protect && wordsOf(text).length >= BARGE_IN_MIN_WORDS) bargeIn();
      }
      if (kind === 'start') watchOnset();
      lastVoiceAt = timers.now();
    },
    echoes,
    isQuiet,
    waitForQuiet,
    release,
  };
}
