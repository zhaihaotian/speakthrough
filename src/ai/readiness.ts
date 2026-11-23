// Readiness: what the Setup screen needs to know before an interview starts. Is there an
// on-device model, can it be downloaded, and does a cloud call get through (App Check + network)?

import type { AiDeps, OnDeviceState, Readiness } from '@/contracts';
import { callModel, withDeadline } from './attempt';
import { realTimers, shouldTryNextModel, toModelError } from './port';
import type { ModelPort, Timers } from './port';
import { resolveRoute } from './router';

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
      if (!deps.online()) return false;
      // A fixed prompt with no user data; walks the same chain as a real interactive call.
      const route = resolveRoute('reviewCode', deps.routing(), { online: true, cloudAllowedForPrivate: false });
      for (const cloudModel of route.cloudModels) {
        try {
          await callModel(port, {
            mode: 'ONLY_IN_CLOUD', system: '', prompt: 'Reply with the single word: ok', schema: null, cloudModel,
            timeoutMs: route.cloudTimeoutMs,
          }, timers);
          return true;
        } catch (err) {
          if (!shouldTryNextModel(toModelError(err))) return false;
        }
      }
      return false;
    },
  };
}
