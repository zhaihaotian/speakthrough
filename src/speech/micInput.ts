// The interview's microphone: one capture opened in the Start click, its VAD and its clips. No
// words come from here: the session hears the clips with the speech engine chosen in Setup.

import type { MicState, SpeechInput, SpeechInputEvents } from '@/contracts';
import { Emitter } from '@/shared/emitter';
import { browserCaptureDeps, createAudioCapture } from './capture/capture';
import type { CaptureDeps, CaptureStatus } from './capture/capture';
import type { VadConfig } from './capture/vad';
import { realTimers } from './env';
import type { Timers } from './env';

export interface MicInputEnv extends Timers {
  /** getUserMedia, the AudioContext and the worklet. Default: the browser's. */
  capture: CaptureDeps;
  vad?: Partial<VadConfig>;
}

export function createMicInputWith(overrides: Partial<MicInputEnv> = {}): SpeechInput {
  const env: MicInputEnv = { ...realTimers, capture: overrides.capture ?? browserCaptureDeps(), ...overrides };
  const emitter = new Emitter<SpeechInputEvents>();
  let state: MicState = 'off';
  let problem: string | null = null;
  let pauses = 0;
  let starting: Promise<void> | null = null;
  let settle: (() => void) | null = null;

  const capture = createAudioCapture(env.capture, env, {
    voice: (active) => { emitter.emit('voice', active); },
    status: (status, reason) => { onStatus(status, reason); },
  }, env.vad);

  function setState(next: MicState): void {
    if (next !== 'starting') {
      const done = settle;
      settle = null;
      starting = null;
      done?.();
    }
    if (next === state) return;
    state = next;
    emitter.emit('state', next);
  }

  function onStatus(status: CaptureStatus, reason: string | null): void {
    if (status === 'opening') setState('starting');
    else if (status === 'live') {
      problem = null;
      setState(pauses > 0 ? 'paused' : 'listening');
    } else if (status === 'failed') {
      // The capture reports a refused microphone as a failure without a reason.
      problem = reason;
      setState(reason === null ? 'denied' : 'error');
    }
  }

  return {
    get state() { return state; },
    get problem() { return problem; },
    start() {
      if (starting) return starting;
      if (state === 'listening' || state === 'paused') return Promise.resolve();
      // A capture that failed may still hold its track: let it go before asking again.
      if (state !== 'off') capture.close();
      // Inside the click, before anything is awaited: getUserMedia and the AudioContext's resume().
      void capture.open();
      if (state !== 'starting') return Promise.resolve();
      starting = new Promise<void>((resolve) => { settle = resolve; });
      return starting;
    },
    stop() {
      pauses = 0;
      capture.setGate(false);
      capture.close();
      problem = null;
      setState('off');
    },
    pause() {
      pauses += 1;
      capture.setGate(true);
      if (state === 'listening') setState('paused');
    },
    resume() {
      if (pauses === 0) return;
      pauses -= 1;
      if (pauses > 0) return;
      capture.setGate(false);
      if (state === 'paused') setState('listening');
    },
    on: (event, cb) => emitter.on(event, cb),
    lastVoiceAt: () => capture.lastVoiceAt(),
    clip: (from, to) => capture.clip(from, to),
  };
}
