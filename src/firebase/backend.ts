// The Backend contract, built on a FirebasePort. All behaviour lives here and in the parts it
// wires together (routing, sign-in, summaries, the cloud check); sdk.ts only forwards calls to the
// Firebase SDK. No Firebase import here.

import type { Backend } from '@/contracts';
import { createAuthState } from './authState';
import type { Log } from './listeners';
import type { AppCheckSetup, FirebasePort, FirebaseWebConfig } from './port';
import { createReachability } from './reachability';
import { createRoutingStore } from './routingStore';
import { createSummaryStore } from './summaryStore';

export interface BackendDeps {
  port: FirebasePort;
  config: FirebaseWebConfig;
  appCheck: AppCheckSetup;
  /** Development build: short Remote Config fetch interval. */
  dev: boolean;
  online?: () => boolean;
  onOnline?: (cb: () => void) => () => void;
  setTimeout?: (cb: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  log?: Log;
}

export function createBackendWith(deps: BackendDeps): Backend {
  const { port } = deps;
  const log = deps.log ?? console;
  let started = false;
  let appCheckStarted = false;
  let aiInstance: unknown = null;

  const online = deps.online ?? (() => true);
  const timers = {
    setTimeout: deps.setTimeout ?? ((cb: () => void, ms: number): unknown => globalThis.setTimeout(cb, ms)),
    clearTimeout: deps.clearTimeout
      ?? ((handle: unknown): void => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>)),
  };

  const routing = createRoutingStore({
    remote: () => (started ? port.remoteConfig : null),
    dev: deps.dev,
    online,
    onOnline: deps.onOnline,
    log,
  });

  const summaries = createSummaryStore({
    store: () => (started ? port.store : null),
    user: () => auth.user(),
    online,
    ...timers,
    log,
  });

  const reachability = createReachability({
    issueToken: () => (started && appCheckStarted ? () => port.issueAppCheckToken() : null),
    online,
    ...timers,
    log,
  });

  const auth = createAuthState({
    auth: () => (started ? port.auth : null),
    online,
    onOnline: deps.onOnline,
    carry: {
      collect: () => summaries.list(),
      restore: async (list) => { await Promise.all(list.map((summary) => summaries.save(summary))); },
    },
    log,
  });

  return {
    init(): void {
      if (started) return;
      port.startApp(deps.config);
      // App Check comes before every other product, so their very first request carries a token.
      try {
        port.startAppCheck(deps.appCheck);
        appCheckStarted = true;
      } catch (err) {
        // Keep going: the on-device model needs no token, and failing here would take the whole
        // AI layer (and with it the on-device path) down with the cloud.
        log.error('[firebase] App Check could not start; cloud calls will be refused', err);
      }
      aiInstance = port.startAi();
      started = true;

      auth.attach();
      void routing.loadCached();
    },

    ai(): unknown {
      if (!started) throw new Error('Backend.init() has not completed, so there is no AI instance yet.');
      return aiInstance;
    },

    routing: routing.current,
    refreshRouting: routing.refresh,
    onRouting: routing.subscribe,

    user: auth.user,
    onUser: auth.subscribe,
    signInAnonymously: auth.signInAnonymously,
    signInWithGoogle: auth.signInWithGoogle,
    signOut: auth.signOut,

    saveSummary: summaries.save,
    listSummaries: summaries.list,
    deleteSummary: summaries.remove,

    cloudReachable: reachability.check,
  };
}
