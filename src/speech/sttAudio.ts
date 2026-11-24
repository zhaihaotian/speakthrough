// The audio side of the English speech input: the app-owned capture, which track the recogniser
// gets, the AudioPath the room shows, and lastVoiceAt in both modes.

import type { AudioPath } from '@/contracts';
import { createAudioCapture } from './capture/capture';
import type { AudioCapture, CaptureDeps, OpenOutcome } from './capture/capture';
import { publishCapture } from './capture/shared';
import type { VadConfig } from './capture/vad';
import type { Timers } from './env';

export interface SpeechAudio {
  readonly path: AudioPath;
  /** Synchronously inside the click: the one getUserMedia of the interview (see AudioCapture.open). */
  open(): Promise<OpenOutcome>;
  /** Ends the track and the recorder (stop()). */
  close(): void;
  /** True while a capture is being opened or is open (a restart must reuse it, not open another). */
  readonly holding: boolean;
  /** Starts `rec` on the shared track when there is one, else on its own microphone. Throws what rec.start() throws. */
  startRecogniser(rec: SpeechRecognition): void;
  /** The recogniser's words changed: the clock lastVoiceAt uses without a live capture. */
  noteText(at: number): void;
  lastVoiceAt(): number;
  clip(from: number, to: number): Promise<Blob | null>;
  /** Paused for the interviewer's voice, the Chinese hold or the user: voice does not count. */
  setGate(gated: boolean): void;
}

export function createSpeechAudio(
  deps: CaptureDeps,
  timers: Timers,
  emit: { voice(active: boolean): void; audio(path: AudioPath): void },
  vad: Partial<VadConfig> = {},
): SpeechAudio {
  let trackFed = false;
  /** start(track) threw once in this interview: later restarts go straight to the own microphone. */
  let trackRejected = false;
  let lastTextAt = 0;
  let path: AudioPath = { capture: 'off', trackFed: false, punctuation: false, reason: null };

  const capture: AudioCapture = createAudioCapture(deps, timers, {
    voice: (active) => { emit.voice(active); },
    status: () => { refresh(); },
  }, vad);

  function compute(): AudioPath {
    const status = capture.status;
    if (status === 'live') return { capture: 'live', trackFed, punctuation: false, reason: null };
    if (status === 'failed') {
      // A refused microphone is reported as the 'denied' MicState, not as a degraded path.
      if (capture.reason === null) return { capture: 'off', trackFed: false, punctuation: false, reason: null };
      return { capture: 'recogniserOnly', trackFed, punctuation: false, reason: capture.reason };
    }
    return { capture: 'off', trackFed, punctuation: false, reason: null };
  }

  function refresh(): void {
    const next = compute();
    if (next.capture === path.capture && next.trackFed === path.trackFed && next.reason === path.reason) return;
    path = next;
    emit.audio(next);
  }

  const shared = {
    track: () => capture.track,
    clip: (from: number, to: number) => capture.clip(from, to),
  };

  return {
    get path() { return path; },
    get holding() { return capture.status === 'opening' || capture.status === 'live' || capture.track !== null; },
    open() {
      // No statement before this one may await: getUserMedia is the first thing the click does.
      const opened = capture.open();
      trackRejected = false;
      publishCapture(shared);
      return opened;
    },
    close() {
      capture.close();
      publishCapture(null);
      trackFed = false;
      trackRejected = false;
      refresh();
    },
    startRecogniser(rec) {
      const track = trackRejected ? null : capture.track;
      if (track && track.readyState !== 'ended') {
        try {
          rec.start(track);
          trackFed = true;
          refresh();
          return;
        } catch (err) {
          console.warn('[speech] the recogniser refused the microphone track', err);
          trackRejected = true;
        }
      }
      trackFed = false;
      refresh();
      rec.start();
    },
    noteText(at) { lastTextAt = at; },
    lastVoiceAt: () => (capture.status === 'live' ? capture.lastVoiceAt() : lastTextAt),
    clip: (from, to) => capture.clip(from, to),
    setGate: (gated) => { capture.setGate(gated); },
  };
}
