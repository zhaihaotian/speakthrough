// The interviewer's voice and turn-taking: speak a line, keep the microphone from hearing it
// (no headphones) or let the candidate cut it off (headphones), and hold unprompted lines until
// the candidate has stopped talking.

import type { SessionCore } from './core';
import { spokenText } from './spokenCode';

export { spokenText };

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
 * The microphone hearing the loudspeaker repeats the interviewer's line in order. Heard words
 * count as an echo when at least this share of them lies in runs of ECHO_RUN_WORDS or more words
 * that appear consecutively in the line. Shared small words ("can", "it") do not make an echo.
 */
const ECHO_SHARE = 0.6;
const ECHO_RUN_WORDS = 3;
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
/** Lines whose echo was heard before the session stops trusting "I'm wearing headphones". */
const ECHO_LINES_BEFORE_FALLBACK = 2;

export const BARGE_IN_NOTE = 'You started talking, so the interviewer stopped. Press ↻ Replay to hear that line again.';
export const ECHO_NOTE = "The microphone is hearing the interviewer's voice, so from now on it waits while the interviewer speaks. With headphones on it can stay open.";
/** Private mode on a browser whose only voices send the text to a speech service (wave 4, decision 2). */
export const TEXT_ONLY_NOTE = "This browser has no voice that runs on this device. In private mode, the interviewer's lines are shown as text only.";

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
}

/** How many of `heard`'s words lie in runs of `minRun` or more words that are consecutive in `line`. */
export function wordsInSharedRuns(heard: readonly string[], line: readonly string[], minRun: number): number {
  let covered = 0;
  let i = 0;
  while (i < heard.length) {
    let best = 0;
    for (let j = 0; j < line.length; j += 1) {
      let k = 0;
      while (i + k < heard.length && j + k < line.length && heard[i + k] === line[j + k]) k += 1;
      if (k > best) best = k;
    }
    if (best >= minRun) {
      covered += best;
      i += best;
    } else {
      i += 1;
    }
  }
  return covered;
}

/** How one line's playback ended. `interrupted`: cut off (barge-in, stop()) before its end. */
export interface SpeakOutcome {
  interrupted: boolean;
}

export interface VoiceOptions {
  /**
   * How long after a line ends the recogniser's words may still be its echo. v0.3: 0 (the echo
   * filter drops words only while a line is actually playing). Default ECHO_TAIL_MS.
   */
  echoTailMs?: number;
}

export interface Voice {
  /**
   * Speaks one line; resolves when playback ended, was interrupted, or failed. Never rejects.
   * `localOnly`: this line must not be given to the cloud voice.
   * `protect`: the candidate cannot cut this line off by talking (the opening: they need to hear
   * the whole problem). What they say meanwhile is still heard and handled afterwards.
   */
  speak(text: string, opts?: { rate?: number; localOnly?: boolean; protect?: boolean }): Promise<SpeakOutcome>;
  stop(): void;
  readonly speaking: boolean;
  /**
   * Voice activity from the recogniser: the candidate started, is mid-sentence, or finished.
   * With headphones, enough interim words while a line is playing cut that line off (barge-in).
   */
  heard(kind: 'start' | 'interim' | 'final', text?: string): void;
  /**
   * True when `text` is the microphone hearing the interviewer's own line (the candidate ticked
   * headphones but the loudspeaker is on). Such words are not the candidate's: no caption, no
   * transcript line, no barge-in. Always false without headphones: the microphone is paused then.
   */
  echoes(text: string): boolean;
  /** True when the candidate is not mid-sentence and has not been heard for `minQuietMs`. */
  isQuiet(minQuietMs: number): boolean;
  /** Resolves once isQuiet(minQuietMs), or after a cap so that noise cannot block the interviewer. */
  waitForQuiet(minQuietMs: number): Promise<void>;
  /** Gives the microphone back if it is still held for playback (finish, dispose). */
  release(): void;
  /** Asks the cloud voice for lines that will probably be spoken soon. Best effort; each line once. */
  prefetch(texts: string[]): void;
  /** Milliseconds since the last line stopped playing (Infinity before the first). */
  msSinceLine(): number;
  /**
   * True when `text`, heard from audio that started at `atMs`, is the tail of the line that just
   * ended (the loudspeaker), with or without headphones. Two words or more.
   */
  tailEcho(text: string, atMs: number): boolean;
  /**
   * Private mode: checks once whether the browser has a voice on this device; when it has none,
   * one system line says the interviewer is text only. Nothing in the other modes.
   */
  noteDeviceVoice(): void;
}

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
  let playing: { text: string; words: string[]; protect: boolean } | null = null;
  /** The line that ended last, for words the recogniser delivers late. */
  let justPlayed: { text: string; words: string[]; endedAt: number } | null = null;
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

  function end(): void {
    active -= 1;
    if (active > 0) return;
    lastEndAt = timers.now();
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
    if (line && wordsInSharedRuns(heardWords, line, ECHO_RUN_WORDS) / heardWords.length >= ECHO_SHARE) return true;
    return promotesEcho(heardWords);
  }

  /** The speech layer's late final of words that were flagged as echo while the line played. */
  function promotesEcho(heardWords: string[]): boolean {
    if (!echoInterim || !justPlayed || timers.now() - justPlayed.endedAt > ECHO_PROMOTE_MS) return false;
    return wordsInSharedRuns(heardWords, echoInterim, ECHO_RUN_WORDS) / heardWords.length >= ECHO_SHARE;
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

  /** May this line go to the cloud voice? Decided here for every line, replays included. */
  function localOnlyFor(requestedLocal: boolean | undefined): boolean {
    if (deviceOnly || !deps.online()) return true;
    return v3 ? false : requestedLocal === true;
  }

  async function speak(raw: string, opts: { rate?: number; localOnly?: boolean; protect?: boolean } = {}): Promise<SpeakOutcome> {
    if (!core.alive()) return { interrupted: true };
    let interrupted = false;
    const rate = opts.rate ?? 1;
    const text = spokenText(raw);
    requested.add(text.trim());
    begin();
    const mine = { text, words: wordsOf(text), protect: opts.protect === true };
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
      if (playing === mine) {
        playing = null;
        justPlayed = { text: mine.text, words: mine.words, endedAt: timers.now() };
      }
      end();
    }
    return { interrupted };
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
    tailEcho(text, atMs) {
      if (!justPlayed || atMs - justPlayed.endedAt > TAIL_ECHO_MS) return false;
      const heardWords = wordsOf(text);
      if (heardWords.length < 2) return false;
      const line = justPlayed.words;
      if (heardWords.length >= ECHO_RUN_WORDS && wordsInSharedRuns(heardWords, line, ECHO_RUN_WORDS) / heardWords.length >= ECHO_SHARE) return true;
      // Two words: only the very end of the line, which is what a loudspeaker tail carries.
      return heardWords.join(' ') === line.slice(-heardWords.length).join(' ');
    },
    noteDeviceVoice() {
      if (!deviceOnly) return;
      let check: Promise<boolean>;
      try {
        check = Promise.resolve(deps.speaker.deviceVoice());
      } catch (err) {
        check = Promise.reject(err);
      }
      check.then((has) => {
        if (!has && core.alive()) core.addLine({ who: 'system', text: TEXT_ONLY_NOTE });
      }).catch((err: unknown) => { console.warn('[session] could not list the voices', err); });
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
        if (headphones && playing && !playing.protect && wordsOf(text).length >= BARGE_IN_MIN_WORDS) {
          playing = null;
          stop();
          core.addLine({ who: 'system', text: BARGE_IN_NOTE });
        }
      }
      lastVoiceAt = timers.now();
    },
    echoes,
    isQuiet,
    waitForQuiet,
    release,
  };
}
