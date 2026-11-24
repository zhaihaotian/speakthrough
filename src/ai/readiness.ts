// Readiness: what the Setup screen needs to know before an interview starts. Is there an
// on-device model, can it be downloaded, and could a cloud call be made at all?

import type { AiDeps, OnDeviceState, Readiness } from '@/contracts';
import { withDeadline } from './attempt';
import { browserDeviceModel, createDeviceSessions } from './deviceSession';
import type { DeviceModel } from './deviceSession';
import { realTimers } from './port';
import type { ModelPort, Timers } from './port';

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

/** `device` is Chrome's LanguageModel (the audio probe asks it directly); null when this browser has none. */
export function createReadinessWith(
  deps: Pick<AiDeps, 'getAi' | 'routing' | 'online'>,
  port: ModelPort,
  timers: Timers = realTimers,
  device: DeviceModel | null = browserDeviceModel(),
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
      let last = -1;
      const report = (fraction: number): void => {
        const value = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
        // Chrome can repeat or rewind its progress events; the bar only moves forward.
        if (value <= last) return;
        last = value;
        onProgress(value);
      };
      await port.downloadOnDevice(report);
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
  };
}
