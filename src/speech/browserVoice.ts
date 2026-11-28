// The interviewer's voice: the browser's own speech synthesis (window.speechSynthesis). It is the
// only voice. It needs no model, no quota and no download; a line it cannot speak ends as `failed`:
// the caption stands and the session says the voice failed.

import type { Speaker, SpeakerState, SpeakOpts, SpokenInfo } from '@/contracts';
import { Emitter } from '@/shared/emitter';
import { noop, realTimers } from './env';
import type { Timers } from './env';

/** The part of SpeechSynthesisUtterance the speaker uses. */
export interface UtteranceLike {
  lang: string;
  rate: number;
  voice: VoiceLike | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
}

/** The part of SpeechSynthesisVoice the speaker reads. */
export interface VoiceLike {
  name: string;
  lang: string;
}

/** The part of window.speechSynthesis the speaker uses. */
export interface SynthLike {
  speak(utterance: UtteranceLike): void;
  cancel(): void;
  getVoices(): VoiceLike[];
}

export interface BrowserVoiceEnv extends Timers {
  /** window.speechSynthesis; null when this browser has none. */
  synth: () => SynthLike | null;
  utterance: (text: string) => UtteranceLike;
}

/**
 * Chrome's own US English voice, the same on Windows, macOS and Linux. Without a voice set, Chrome
 * takes the first en-US voice of the system, which on a Mac whose system voice is not English can
 * be a novelty voice; a browser without this one gets that choice.
 */
export const VOICE_NAME = 'Google US English';
export const LANG = 'en-US';
/** A sentence that has not started this long after its turn came has stalled: the line fails. */
export const START_WAIT_MS = 6000;
const MIN_RATE = 0.5;
const MAX_RATE = 2;

function browserSynth(): SynthLike | null {
  const g = globalThis as { speechSynthesis?: SpeechSynthesis };
  return (g.speechSynthesis as unknown as SynthLike | undefined) ?? null;
}

function browserUtterance(text: string): UtteranceLike {
  return new SpeechSynthesisUtterance(text) as unknown as UtteranceLike;
}

/** A line as it is spoken: runs of spaces collapsed, blank lines dropped. */
function cleanLine(text: string): string {
  return text.split(/[\r\n]+/).map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

/**
 * The line cut at sentence ends, one utterance each: Chrome's network voices stop about 15 s into
 * an utterance, and a paragraph read aloud in the report is longer than that.
 */
export function sentences(line: string): string[] {
  const out: string[] = [];
  for (const part of line.split('\n')) {
    for (const piece of part.match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g) ?? []) {
      const sentence = piece.trim();
      if (sentence !== '') out.push(sentence);
    }
  }
  return out;
}

interface Line {
  spoke: SpokenInfo['voice'];
  done: boolean;
  failed: boolean;
  /** Held until the line ends: Chrome drops the events of an utterance nobody references. */
  utterances: UtteranceLike[];
  cancelWait: () => void;
  resolve: (info: SpokenInfo) => void;
}

export function createBrowserSpeaker(overrides: Partial<BrowserVoiceEnv> = {}): Speaker {
  const env: BrowserVoiceEnv = { ...realTimers, synth: browserSynth, utterance: browserUtterance, ...overrides };
  const emitter = new Emitter<{ state: (state: SpeakerState) => void }>();
  let state: SpeakerState = 'idle';
  let current: Line | null = null;

  function setState(next: SpeakerState): void {
    if (next === state) return;
    state = next;
    emitter.emit('state', next);
  }

  function synth(): SynthLike | null {
    try {
      return env.synth();
    } catch {
      return null;
    }
  }

  function voice(engine: SynthLike): VoiceLike | null {
    try {
      return engine.getVoices().find((v) => v.name === VOICE_NAME) ?? null;
    } catch {
      return null;
    }
  }

  function finish(line: Line, interrupted: boolean, keepState = false): void {
    if (line.done) return;
    line.done = true;
    line.cancelWait();
    // Whatever is still queued for the line must not play after it was cut off or failed.
    if (interrupted || line.failed) {
      try {
        synth()?.cancel();
      } catch (err) {
        console.warn('[speech] stopping the voice failed', err);
      }
    }
    if (current === line) {
      current = null;
      if (!keepState) setState('idle');
    }
    line.resolve({ voice: line.spoke, interrupted, ...(line.failed ? { failed: true } : {}) });
  }

  function fail(line: Line, why: string): void {
    if (line.done) return;
    console.warn(`[speech] the interviewer's voice failed: ${why}`);
    line.failed = true;
    finish(line, false);
  }

  /** The next sentence must start within START_WAIT_MS. */
  function waitForStart(line: Line): void {
    line.cancelWait();
    const timer = env.setTimeout(() => { fail(line, 'the speech did not start'); }, START_WAIT_MS);
    line.cancelWait = () => { env.clearTimeout(timer); };
  }

  function start(line: Line, engine: SynthLike, parts: string[], rate: number): void {
    const chosen = voice(engine);
    parts.forEach((text, index) => {
      const utterance = env.utterance(text);
      utterance.lang = LANG;
      utterance.rate = rate;
      if (chosen) utterance.voice = chosen;
      utterance.onstart = () => {
        if (line.done) return;
        line.cancelWait();
        line.spoke = 'browser';
        setState('speaking');
      };
      utterance.onend = () => {
        if (line.done) return;
        if (index === parts.length - 1) finish(line, false);
        else waitForStart(line);
      };
      utterance.onerror = (event) => {
        if (line.done) return;
        const error = event.error ?? 'unknown';
        // Cancelled from outside this speaker: a stop, not a failing voice.
        if (error === 'interrupted' || error === 'canceled') finish(line, true);
        else fail(line, `speech synthesis error "${error}"`);
      };
      line.utterances.push(utterance);
    });
    waitForStart(line);
    for (const utterance of line.utterances) {
      if (line.done) return;
      engine.speak(utterance);
    }
  }

  function speak(text: string, opts: SpeakOpts = {}): Promise<SpokenInfo> {
    // The previous line is cut off; the state goes straight to this line's, without an idle blip.
    if (current) finish(current, true, true);
    const parts = sentences(cleanLine(text));
    if (parts.length === 0) {
      setState('idle');
      return Promise.resolve({ voice: 'none', interrupted: false });
    }
    const requested = opts.rate ?? 1;
    const rate = Number.isFinite(requested) ? Math.min(MAX_RATE, Math.max(MIN_RATE, requested)) : 1;

    return new Promise<SpokenInfo>((resolve) => {
      const line: Line = { spoke: 'none', done: false, failed: false, utterances: [], cancelWait: noop, resolve };
      current = line;
      setState('loading');
      // A state listener may already have stopped the speaker again.
      if (line.done) return;
      const engine = synth();
      if (!engine) {
        fail(line, 'this browser has no speech synthesis');
        return;
      }
      try {
        start(line, engine, parts, rate);
      } catch (err) {
        // speak() never rejects: the caller shows the failure next to the caption.
        fail(line, `the line could not be started: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
  }

  return {
    get state() { return state; },
    speak,
    stop() {
      if (current) finish(current, true);
    },
    unlock() {
      // Chrome lists its voices only once asked; asked now, they are there for the first line.
      try {
        synth()?.getVoices();
      } catch {
        // Nothing to warm: speak() reports a missing voice when a line is spoken.
      }
    },
    on: (_event, cb) => emitter.on('state', cb),
  };
}
