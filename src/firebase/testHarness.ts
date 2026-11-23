// Shared setup for the backend tests: a Backend wired to the in-memory FakePort, with
// controllable timers, connectivity and logging.

import { vi } from 'vitest';
import type { Backend, SessionSummary } from '@/contracts';
import { createBackendWith } from './backend';
import type { BackendDeps } from './backend';
import { FIREBASE_CONFIG } from './config';
import { createFakePort } from './fakePort';
import type { FakePort } from './fakePort';
import type { PortUser } from './port';

export const ANON: PortUser = { uid: 'anon-1', anonymous: true, name: null };
export const GOOGLE: PortUser = { uid: 'google-1', anonymous: false, name: 'Ada Lovelace' };

export function summary(id = 's1', startedAt = 1_795_000_000_000, patch: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id,
    problemId: 'longest-substring',
    problemTitle: 'Longest substring without repeats',
    startedAt,
    durationSec: 660,
    scores: { clarify: 3, solve: 4, code: 3, verify: 2, communicate: 3 },
    hintsUsed: 1,
    hybrid: { onDevice: 15, cloud: 2, avgOnDeviceMs: 612 },
    source: 'cloud',
    ...patch,
  };
}

/** Lets every already-resolved promise chain run to its end. No timers involved. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

export interface Harness {
  backend: Backend;
  port: FakePort;
  log: { warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
  timers: { cb: () => void; ms: number; cleared: boolean }[];
  /** Fires the browser's "online" event for whoever is listening. */
  goOnline(): void;
  onlineListeners(): number;
  online: { value: boolean };
}

export function harness(patch: Partial<BackendDeps> = {}): Harness {
  const port = createFakePort();
  const log = { warn: vi.fn(), error: vi.fn() };
  const timers: Harness['timers'] = [];
  const onlineCallbacks = new Set<() => void>();
  const online = { value: true };
  const backend = createBackendWith({
    port,
    config: FIREBASE_CONFIG,
    appCheck: { debugToken: 'debug-token-for-tests', siteKey: 'site-key' },
    dev: true,
    online: () => online.value,
    onOnline: (cb) => {
      onlineCallbacks.add(cb);
      return () => { onlineCallbacks.delete(cb); };
    },
    setTimeout: (cb, ms) => {
      const timer = { cb, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (handle) => { (handle as { cleared: boolean }).cleared = true; },
    log,
    ...patch,
  });
  return {
    backend, port, log, timers, online,
    goOnline: () => { for (const cb of [...onlineCallbacks]) cb(); },
    onlineListeners: () => onlineCallbacks.size,
  };
}

/** A started backend with a signed-in user, and the call log cleared. */
export async function signedIn(user: PortUser = ANON, patch: Partial<BackendDeps> = {}): Promise<Harness> {
  const h = harness(patch);
  h.backend.init();
  h.port.emitUser(user);
  await settle();
  h.port.calls.length = 0;
  return h;
}
