// Readiness: what the Setup screen needs to know before an interview starts. Is Gemini Nano here
// (for text and for audio), can it be downloaded, could a cloud call be made at all, and does the
// local Whisper server answer?

import type { AiDeps, OnDeviceState, Readiness } from '@/contracts';
import { withDeadline } from './attempt';
import { AUDIO_IN, browserDeviceModel, createDeviceSessions } from './deviceSession';
import type { DeviceModel } from './deviceSession';
import { realTimers } from './port';
import type { ModelPort, Timers } from './port';
import type { ServerHealth, SpeechServer } from './speechServer';

/** Chrome's availability() has been seen to never answer; after this long we say so. */
export const AVAILABILITY_TIMEOUT_MS = 8000;

const STATES: readonly OnDeviceState[] = ['unsupported', 'unavailable', 'downloadable', 'downloading', 'available'];

/** Asks Chrome with a deadline; an answer we do not know (an older or newer Chrome) means "cannot run it". */
async function probe(ask: () => Promise<AvailabilityStatus | 'unsupported'>, timers: Timers): Promise<OnDeviceState> {
  try {
    const status = await withDeadline(ask(), AVAILABILITY_TIMEOUT_MS, timers, 'not_responding' as const);
    return STATES.includes(status) || status === 'not_responding' ? status : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

/** Progress for a bar that only moves forward (Chrome can repeat or rewind its events), 0–1. */
function forwardOnly(onProgress: (fraction: number) => void): (fraction: number) => void {
  let last = -1;
  return (fraction) => {
    const value = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
    if (value <= last) return;
    last = value;
    onProgress(value);
  };
}

/**
 * `device` is Chrome's LanguageModel (the audio probe and download ask it directly); null when this
 * browser has none. `server`: the local Whisper server; null (the default) = none.
 */
export function createReadinessWith(
  deps: Pick<AiDeps, 'getAi' | 'routing' | 'online'>,
  port: ModelPort,
  timers: Timers = realTimers,
  device: DeviceModel | null = browserDeviceModel(),
  server: SpeechServer | null = null,
): Readiness {
  const sessions = createDeviceSessions(device);
  return {
    onDevice(): Promise<OnDeviceState> {
      return probe(() => port.onDeviceAvailability(), timers);
    },

    /** Audio + English text input (hearTurn, the Chinese hold), with the same timeout as onDevice. */
    onDeviceAudio(): Promise<OnDeviceState> {
      return probe(() => sessions.audioAvailability(), timers);
    },

    async downloadOnDevice(onProgress: (fraction: number) => void): Promise<void> {
      const report = forwardOnly(onProgress);
      await port.downloadOnDevice(report);
      report(1);
    },

    /** One session with audio input, created in the click with a download monitor, then destroyed. */
    async downloadOnDeviceAudio(onProgress: (fraction: number) => void): Promise<void> {
      if (!device) throw new Error('This browser has no Gemini Nano.');
      const report = forwardOnly(onProgress);
      const session = await device.create({
        expectedInputs: AUDIO_IN.map((e) => ({ ...e })),
        monitor: (m) => { m.addEventListener('downloadprogress', (e) => { report(e.loaded); }); },
      });
      session.destroy();
      const state = await probe(() => sessions.audioAvailability(), timers);
      if (state !== 'available') throw new Error(`Gemini Nano cannot take audio yet (${state}).`);
      report(1);
    },

    async cloud(): Promise<boolean> {
      // Cheap on purpose: a model request here would spend free-tier quota (some models allow 20
      // a day) every time Setup opens. The app asks Firebase for an App Check token instead
      // (Backend.cloudReachable); this answers "could a cloud call even be attempted?".
      if (!deps.online()) return false;
      try {
        const ai = deps.getAi();
        return ai !== null && ai !== undefined;
      } catch {
        return false;
      }
    },

    /**
     * GET /health on LOCAL_SPEECH_SERVER (1.5 s) from any page; null when it does not answer. The
     * answer carries /health's `device` (Setup's Whisper card is ready only for 'cuda').
     */
    speechServer(): Promise<ServerHealth | null> {
      return server ? server.health() : Promise.resolve(null);
    },
  };
}
