// The hold-key recogniser of Chinese help: a zh-CN SpeechRecognition that only ever runs on this
// device, alive from key-down to key-up.

import { getRecognitionCtor, realTimers } from './env';
import type { Timers } from './env';
import { ZH_MESSAGES } from './zhMessages';

export interface ZhCaptureEnv extends Timers {
  recognition: () => SpeechRecognitionStatic | null;
  /** v0.3: the interview's microphone track to listen on (null: the recogniser opens its own). */
  track?: () => MediaStreamTrack | null;
  /** v0.3: the zh tag Chrome reports available ('zh-CN' or 'cmn-Hans-CN'). */
  lang?: () => string;
}

export interface ZhCapture {
  /** True from key-down to key-up. */
  readonly active: boolean;
  /** Key down. Resolves when listening (or when the key is already up again). Rejects with a readable Error. */
  begin(onInterim: (zh: string) => void): Promise<void>;
  /** Key up. The Chinese that was heard, '' when nothing was. Rejects when listening failed and nothing was heard. */
  end(): Promise<string>;
}

const ZH_LANG = 'zh-CN';
/** After key-up, how long to wait for the recogniser's last final. */
const LAST_FINAL_MS = 800;
/** begin() resolves by then even if the recogniser has not reported its start. */
const BEGIN_SETTLE_MS = 3000;
/** While the key is held, a session that ends by itself is reopened this many times at most. */
const MAX_REOPENS = 4;
const REOPEN_DELAY_MS = 120;

function speechError(code: SpeechRecognitionErrorCode): Error | null {
  switch (code) {
    case 'no-speech':
    case 'aborted':
      return null;
    case 'not-allowed':
      return new Error(ZH_MESSAGES.micBlocked);
    case 'audio-capture':
      return new Error(ZH_MESSAGES.noMic);
    case 'language-not-supported':
      return new Error(ZH_MESSAGES.packMissing);
    case 'service-not-allowed':
      return new Error(ZH_MESSAGES.serviceBlocked);
    default:
      return new Error(ZH_MESSAGES.speechFailed);
  }
}

/** Chinese segments join without spaces; two Latin words meeting at a seam still need one. */
function joinZh(parts: string[]): string {
  let out = '';
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    out += /[A-Za-z0-9]$/.test(out) && /^[A-Za-z0-9]/.test(part) ? ` ${part}` : part;
  }
  return out;
}

interface Capture {
  rec: SpeechRecognition | null;
  finals: string[];
  interim: string;
  onInterim: (zh: string) => void;
  /** end() was called: no more interim callbacks, no more reopening. */
  closing: boolean;
  /** The current recogniser session has ended. */
  ended: boolean;
  started: boolean;
  reopens: number;
  error: Error | null;
  reopenTimer: unknown;
  /** Whoever is waiting for the session to start or to end. */
  waiters: Set<() => void>;
}

function wake(cap: Capture): void {
  for (const waiter of [...cap.waiters]) waiter();
}

export function createZhCapture(overrides: Partial<ZhCaptureEnv> = {}): ZhCapture {
  const env: ZhCaptureEnv = { ...realTimers, recognition: getRecognitionCtor, ...overrides };
  let capture: Capture | null = null;
  let active = false;

  function detach(cap: Capture): void {
    if (cap.reopenTimer !== null) { env.clearTimeout(cap.reopenTimer); cap.reopenTimer = null; }
    const rec = cap.rec;
    if (!rec) return;
    rec.onstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
  }

  function open(cap: Capture, Ctor: SpeechRecognitionStatic): void {
    cap.reopenTimer = null;
    if (cap.closing || capture !== cap) return;
    const rec = new Ctor();
    // Without this property the recogniser would send the audio to a server. Never for Chinese help.
    if (!('processLocally' in rec)) throw new Error(ZH_MESSAGES.noSpeech);
    rec.lang = env.lang?.() ?? ZH_LANG;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.processLocally = true;
    cap.rec = rec;
    cap.ended = false;

    rec.onstart = () => {
      if (cap.rec !== rec) return;
      cap.started = true;
      wake(cap);
    };
    rec.onresult = (ev) => {
      if (cap.rec !== rec) return;
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const result = ev.results[i];
        const best = result?.[0];
        if (!result || !best) continue;
        if (result.isFinal) cap.finals.push(best.transcript);
        else interim += best.transcript;
      }
      cap.interim = interim;
      if (cap.closing) return;
      try {
        cap.onInterim(joinZh([...cap.finals, interim]));
      } catch (err) {
        console.error('[speech] Chinese interim callback threw', err);
      }
    };
    rec.onerror = (ev) => {
      if (cap.rec !== rec) return;
      const error = speechError(ev.error);
      if (!error) return;
      cap.error ??= error;
      wake(cap);
    };
    rec.onend = () => {
      if (cap.rec !== rec) return;
      cap.ended = true;
      // Whatever was still interim will never be finalised: keep it.
      if (cap.interim) {
        cap.finals.push(cap.interim);
        cap.interim = '';
      }
      const reopen = !cap.closing && !cap.error && capture === cap && cap.reopens < MAX_REOPENS;
      if (reopen) {
        // The key is still held: Chrome ended the session by itself (silence, or the English
        // recogniser was still closing and took this one down with it).
        cap.reopens += 1;
        cap.reopenTimer = env.setTimeout(() => {
          try {
            open(cap, Ctor);
          } catch (err) {
            cap.error ??= err instanceof Error ? err : new Error(ZH_MESSAGES.speechFailed);
            wake(cap);
          }
        }, REOPEN_DELAY_MS);
        return;
      }
      wake(cap);
    };
    startOn(rec, env.track?.() ?? null);
  }

  /** The shared track when there is a live one; the recogniser's own microphone otherwise. */
  function startOn(rec: SpeechRecognition, track: MediaStreamTrack | null): void {
    if (track && track.readyState !== 'ended') {
      try {
        rec.start(track);
        return;
      } catch (err) {
        console.warn('[speech] the Chinese recogniser refused the microphone track', err);
      }
    }
    rec.start();
  }

  /** Resolves when `done()` is true after a wake, or after `ms`. */
  function waitFor(cap: Capture, done: () => boolean, ms: number): Promise<void> {
    if (done()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const finish = (): void => {
        env.clearTimeout(timer);
        cap.waiters.delete(check);
        resolve();
      };
      const check = (): void => { if (done()) finish(); };
      const timer = env.setTimeout(finish, ms);
      cap.waiters.add(check);
    });
  }

  async function begin(onInterim: (zh: string) => void): Promise<void> {
    const Ctor = env.recognition();
    if (!Ctor) throw new Error(ZH_MESSAGES.noSpeech);
    if (capture && !capture.closing) {
      // Key repeat: the capture is already running.
      capture.onInterim = onInterim;
      return;
    }
    const cap: Capture = {
      rec: null, finals: [], interim: '', onInterim, closing: false, ended: false, started: false,
      reopens: 0, error: null, reopenTimer: null, waiters: new Set(),
    };
    capture = cap;
    active = true;
    try {
      open(cap, Ctor);
      await waitFor(cap, () => cap.started || cap.closing || cap.error !== null || (cap.ended && cap.reopenTimer === null), BEGIN_SETTLE_MS);
      if (cap.error && !cap.started) throw cap.error;
    } catch (err) {
      if (capture === cap) {
        capture = null;
        active = false;
      }
      cap.closing = true;
      const rec = cap.rec;
      detach(cap);
      try { rec?.abort(); } catch { /* never started */ }
      throw err instanceof Error ? err : new Error(ZH_MESSAGES.speechFailed);
    }
  }

  async function end(): Promise<string> {
    const cap = capture;
    active = false;
    if (!cap || cap.closing) return '';
    cap.closing = true;
    wake(cap);
    if (cap.reopenTimer !== null) { env.clearTimeout(cap.reopenTimer); cap.reopenTimer = null; }

    const rec = cap.rec;
    if (rec && !cap.ended) {
      // stop() (not abort) lets the recogniser deliver the final for the last words.
      try { rec.stop(); } catch { /* never started */ }
      await waitFor(cap, () => cap.ended, LAST_FINAL_MS);
      if (!cap.ended) {
        // The English recogniser is about to resume and Chrome runs one at a time.
        try { rec.abort(); } catch { /* already gone */ }
      }
    }
    detach(cap);
    if (capture === cap) capture = null;

    const zh = joinZh([...cap.finals, cap.interim]);
    if (!zh && cap.error) throw cap.error;
    return zh;
  }

  return {
    get active() { return active; },
    begin,
    end,
  };
}
