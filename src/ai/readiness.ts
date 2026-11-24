// Readiness: what the Setup screen needs to know before an interview starts. Is there an
// on-device model, can it be downloaded, and could a cloud call be made at all?

import type { AiDeps, OnDeviceState, Readiness } from '@/contracts';
import { withDeadline } from './attempt';
import { realTimers } from './port';
import type { ModelPort, Timers } from './port';

/** Chrome's availability() has been seen to never answer; after this long we say so. */
export const AVAILABILITY_TIMEOUT_MS = 8000;

const STATES: readonly OnDeviceState[] = ['unsupported', 'unavailable', 'downloadable', 'downloading', 'available'];

export function createReadinessWith(
  deps: Pick<AiDeps, 'getAi' | 'routing' | 'online'>,
  port: ModelPort,
  timers: Timers = realTimers,
): Readiness {
  return {
    async onDevice(): Promise<OnDeviceState> {
      try {
        const status = await withDeadline(port.onDeviceAvailability(), AVAILABILITY_TIMEOUT_MS, timers, 'not_responding' as const);
        // An answer we do not know (an older or newer Chrome) is treated as "cannot run it".
        return STATES.includes(status) || status === 'not_responding' ? status : 'unavailable';
      } catch {
        return 'unavailable';
      }
    },

    // ITER2-STUB(ai): probe LanguageModel.availability with expectedInputs [audio, text en] (sdk.ts).
    async onDeviceAudio(): Promise<OnDeviceState> {
      return 'unavailable';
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
