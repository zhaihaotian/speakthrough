// Who is signed in, and the three ways that changes: a silent anonymous account (so history can
// sync from the first session), an upgrade of that account to Google, and sign-out.

import type { BackendUser, SessionSummary } from '@/contracts';
import { codeOf, createListeners, describeError } from './listeners';
import type { Log } from './listeners';
import type { AuthPort, PortUser } from './port';
import { singleFlight } from './singleFlight';

/** The user closed or abandoned the popup: not an error, they simply stay as they were. */
const CANCELLED = new Set(['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled']);

/** Linking failed because this Google account already has a Speakthrough user. */
const ACCOUNT_EXISTS = new Set(['auth/credential-already-in-use', 'auth/email-already-in-use']);

/**
 * Guest sign-in failures that a returning connection can cure. Every other `auth/...` code is an
 * answer from the service, nearly always about how the Firebase project is set up (Authentication
 * or its Anonymous provider turned off, a restricted key): asking again gets the same answer, so
 * we stop until the user asks to sign in.
 */
const CONNECTION_TROUBLE = new Set(['auth/network-request-failed', 'auth/timeout']);

/**
 * Why sign-in failed, in plain words and without a full stop, so a caller can show the text on
 * its own or inside a sentence. The SDK code is appended ("... (auth/popup-blocked)") so callers
 * can tell the cases apart without importing Firebase.
 */
const REASONS: Record<string, string> = {
  'auth/popup-blocked': 'The browser blocked the sign-in window',
  'auth/network-request-failed': 'The sign-in service could not be reached',
  'auth/operation-not-allowed': 'Google sign-in is not turned on for this app yet',
  'auth/configuration-not-found': 'Sign-in is not turned on for this app yet',
  'auth/admin-restricted-operation': 'Sign-in is not turned on for this app yet',
  'auth/unauthorized-domain': 'Google sign-in is not set up for this web address yet',
  'auth/web-storage-unsupported': 'Sign-in needs browser storage, which is turned off in this window',
  'auth/operation-not-supported-in-this-environment': 'Sign-in does not work in this kind of window',
};

function signInFailure(err: unknown): Error {
  const code = codeOf(err);
  const reason = REASONS[code] ?? 'Google sign-in did not complete';
  return new Error(code ? `${reason} (${code})` : reason, { cause: err });
}

export interface AuthState {
  /** Starts following the SDK's auth state. Safe to call once after the backend has started. */
  attach(): void;
  user(): BackendUser | null;
  subscribe(cb: (user: BackendUser | null) => void): () => void;
  signInAnonymously(): Promise<void>;
  signInWithGoogle(): Promise<void>;
  signOut(): Promise<void>;
}

export interface AuthStateDeps {
  /** null until the backend has been initialised. */
  auth(): AuthPort | null;
  online(): boolean;
  /** Calls `cb` each time the browser comes back online; returns the unsubscribe. */
  onOnline?: (cb: () => void) => () => void;
  /**
   * Summaries to carry along when signing in switches to a different account (the Google account
   * already existed): collect() runs as the old user, restore() as the new one. Neither rejects.
   */
  carry: {
    collect(): Promise<SessionSummary[]>;
    restore(summaries: SessionSummary[]): Promise<void>;
  };
  log: Log;
}

function sameUser(a: BackendUser | null, b: BackendUser | null): boolean {
  if (a === null || b === null) return a === b;
  return a.uid === b.uid && a.anonymous === b.anonymous && a.name === b.name;
}

export function createAuthState(deps: AuthStateDeps): AuthState {
  const listeners = createListeners<BackendUser | null>(deps.log);
  let current: BackendUser | null = null;
  let stopRetrying: (() => void) | null = null;
  /** The project refused guest sign-in: no further attempt until the user asks to sign in. */
  let refused = false;
  let lastComplaint = '';

  /** Keeps the same object until something about the user really changes. */
  function setUser(next: PortUser | null): void {
    const user = next ? { uid: next.uid, anonymous: next.anonymous, name: next.name } : null;
    // Somebody is signed in, so an earlier failure is over: the next one is worth a line again.
    if (user) lastComplaint = '';
    if (sameUser(current, user)) return;
    current = user;
    listeners.emit(current);
  }

  /** Reads the user back from the SDK; used where no auth-state event is guaranteed to fire. */
  function refresh(auth: AuthPort): void {
    try {
      setUser(auth.currentUser());
    } catch (err) {
      deps.log.error('[firebase] could not read the signed-in user', err);
    }
  }

  function cancelRetry(): void {
    stopRetrying?.();
    stopRetrying = null;
  }

  /** One console line per reason: a retry that fails the same way again has nothing new to say. */
  function complain(line: string): void {
    if (line === lastComplaint) return;
    lastComplaint = line;
    deps.log.warn(line);
  }

  const signInAnonymously = singleFlight(async () => {
    const auth = deps.auth();
    if (!auth) return;
    try {
      // Wait for the saved user first: signing in anonymously over a restored Google session
      // would replace it with a brand-new empty account.
      await auth.ready();
      if (!auth.currentUser()) {
        if (refused) return;
        // A saved user needs no network; creating one does. Offline, wait for the connection
        // instead of sending a request that can only fail.
        if (!deps.online()) throw new Error('offline');
        await auth.signInAnonymously();
      }
      refresh(auth);
      cancelRetry();
      refused = false;
    } catch (err) {
      const code = codeOf(err);
      if (code.startsWith('auth/') && !CONNECTION_TROUBLE.has(code)) {
        // The app works without an account; it only loses the synced copy of the scores.
        refused = true;
        cancelRetry();
        complain(`[firebase] guest sign-in was refused (${code}); history stays on this device. Not trying again until the user asks to sign in or the page reloads`);
        return;
      }
      complain(`[firebase] anonymous sign-in failed; history stays on this device for now (${describeError(err)})`);
      // Usually this is a first visit without a connection: try once more when it comes back.
      if (!stopRetrying && deps.onOnline) stopRetrying = deps.onOnline(() => { void signInAnonymously(); });
    }
  });

  async function upgradeAnonymous(auth: AuthPort): Promise<void> {
    try {
      // Linking keeps the uid, so everything already synced stays with the user.
      await auth.linkWithGoogle();
    } catch (err) {
      if (!ACCOUNT_EXISTS.has(codeOf(err))) throw err;
      // This Google account was used before (another device, or before signing out here). Switch
      // to it, and copy this guest account's summaries over so nothing disappears from History.
      const carried = await deps.carry.collect();
      await auth.signInWithLinkError(err);
      refresh(auth);
      await deps.carry.restore(carried);
    }
  }

  const signInWithGoogle = singleFlight(async () => {
    const auth = deps.auth();
    if (!auth) throw new Error('Sign-in is not available right now');
    // The user is asking to sign in, so a guest sign-in the project refused earlier gets a fresh
    // try as well (sign-in may have been turned on since the page loaded).
    const retryGuest = refused;
    refused = false;
    try {
      await auth.ready();
      const before = auth.currentUser();
      if (before && !before.anonymous) return;
      if (before) await upgradeAnonymous(auth);
      else await auth.signInWithGoogle();
      cancelRetry();
    } catch (err) {
      if (CANCELLED.has(codeOf(err))) return;
      deps.log.warn(`[firebase] Google sign-in failed (${describeError(err)})`);
      throw signInFailure(err);
    } finally {
      // A link does not fire an auth-state event (same uid), so read the user back here.
      refresh(auth);
      // Not awaited: the button stops spinning when the Google attempt ends. After the popup,
      // because a request before it could cost the click its right to open one.
      if (retryGuest && current === null) void signInAnonymously();
    }
  });

  async function signOut(): Promise<void> {
    const auth = deps.auth();
    if (!auth) return;
    // An explicit sign-out must not be undone by a queued anonymous retry, now or after a later
    // Google window that the user closes.
    cancelRetry();
    refused = false;
    try {
      await auth.signOut();
    } catch (err) {
      deps.log.warn(`[firebase] sign-out failed (${describeError(err)})`);
      throw new Error(`Sign-out failed (${describeError(err)})`, { cause: err });
    } finally {
      refresh(auth);
    }
  }

  return {
    attach(): void {
      try {
        deps.auth()?.onUser(setUser);
      } catch (err) {
        // Without auth the app still runs; history simply stays on this device.
        deps.log.error('[firebase] could not start authentication', err);
      }
    },
    user: () => current,
    subscribe: listeners.add,
    signInAnonymously,
    signInWithGoogle,
    signOut,
  };
}
