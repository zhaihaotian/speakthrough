// The live routing policy: bundled defaults, overlaid with the validated Remote Config value.
// Loading and fetching can fail in any way; the policy on hand always stays valid.

import { DEFAULT_ROUTING, REMOTE_CONFIG_KEY } from '@/contracts';
import type { RoutingPolicy } from '@/contracts';
import { createListeners, describeError } from './listeners';
import type { Log } from './listeners';
import type { RemoteConfigPort } from './port';
import { validateRouting } from './routing';
import { singleFlight } from './singleFlight';

/** How fresh a cached config must be before the SDK asks the server again. */
export const FETCH_INTERVAL_DEV_MS = 10_000;
export const FETCH_INTERVAL_PROD_MS = 60 * 60 * 1000;
/** Give up on a slow fetch well before the SDK's one-minute default. */
export const FETCH_TIMEOUT_MS = 10_000;

export interface RoutingStore {
  current(): RoutingPolicy;
  subscribe(cb: (policy: RoutingPolicy) => void): () => void;
  /** Applies the config activated on an earlier visit, so a returning user starts with it. Never rejects. */
  loadCached(): Promise<void>;
  /** Fetches and activates. Never rejects; on failure the current policy stays. */
  refresh(): Promise<void>;
}

export interface RoutingStoreDeps {
  /** null until the backend has been initialised. */
  remote(): RemoteConfigPort | null;
  dev: boolean;
  online(): boolean;
  /** Calls `cb` each time the browser comes back online; returns the unsubscribe. */
  onOnline?: (cb: () => void) => () => void;
  log: Log;
}

export function createRoutingStore(deps: RoutingStoreDeps): RoutingStore {
  const listeners = createListeners<RoutingPolicy>(deps.log);
  let policy = validateRouting(DEFAULT_ROUTING, null).policy;
  let fingerprint = JSON.stringify(policy);
  let fetched = false;
  let lastComplaint = '';
  let stopRetrying: (() => void) | null = null;

  /** A refresh that could not reach the server is tried again when the connection returns. */
  function retryWhenOnline(): void {
    if (!stopRetrying && deps.onOnline) stopRetrying = deps.onOnline(() => { void refresh(); });
  }

  function apply(raw: string): void {
    const { policy: next, rejected } = validateRouting(DEFAULT_ROUTING, raw);
    const complaint = rejected.join(', ');
    if (complaint !== '' && complaint !== lastComplaint) {
      deps.log.warn(`[firebase] Remote Config ${REMOTE_CONFIG_KEY}: ignored invalid fields (defaults kept): ${complaint}`);
    }
    lastComplaint = complaint;

    const print = JSON.stringify(next);
    if (print === fingerprint) return;
    policy = next;
    fingerprint = print;
    listeners.emit(policy);
  }

  const refresh = singleFlight(async () => {
    try {
      const remote = deps.remote();
      if (!remote) return;
      if (!deps.online()) {
        // Nothing to reach, and the SDK's offline failure surfaces as uncaught errors in the console.
        retryWhenOnline();
        return;
      }
      const raw = await remote.fetch(REMOTE_CONFIG_KEY, {
        minimumFetchIntervalMs: deps.dev ? FETCH_INTERVAL_DEV_MS : FETCH_INTERVAL_PROD_MS,
        fetchTimeoutMs: FETCH_TIMEOUT_MS,
      });
      fetched = true;
      stopRetrying?.();
      stopRetrying = null;
      apply(raw);
    } catch (err) {
      deps.log.warn(`[firebase] Remote Config fetch failed; keeping the current routing policy (${describeError(err)})`);
      retryWhenOnline();
    }
  });

  return {
    current: () => policy,
    subscribe: listeners.add,

    async loadCached(): Promise<void> {
      try {
        const raw = await deps.remote()?.cached(REMOTE_CONFIG_KEY);
        // A fetch that finished first is newer than anything saved by an earlier visit.
        if (raw !== undefined && !fetched) apply(raw);
      } catch {
        // No usable saved config (first visit, storage blocked): the defaults stand.
      }
    },

    refresh,
  };
}
