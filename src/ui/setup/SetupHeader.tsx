import { useCallback, useEffect, useState } from 'react';
import type { Backend, BackendUser } from '@/contracts';
import { BusyButton } from '@/ui/components/BusyButton';
import { useAsyncAction } from '@/ui/components/hooks';
import { Notice } from '@/ui/components/Notice';

type AuthBackend = Pick<Backend, 'user' | 'onUser' | 'signInWithGoogle' | 'signOut'>;

function useBackendUser(backend: AuthBackend): [BackendUser | null, () => void] {
  // State + subscription rather than useSyncExternalStore: user() is not promised to return the
  // same object between calls, and an unstable snapshot would make React re-render forever.
  const [user, setUser] = useState<BackendUser | null>(() => backend.user());
  useEffect(() => {
    setUser(backend.user());
    return backend.onUser((next) => setUser(next));
  }, [backend]);
  const reread = useCallback(() => setUser(backend.user()), [backend]);
  return [user, reread];
}

/**
 * The backend appends the SDK code ("… (auth/popup-blocked)") so callers can tell cases apart. It
 * is matched on, never shown: the sentence before it already says what happened.
 */
function withoutCode(reason: string): string {
  return reason.replace(/\s*\((?:auth|firebase)\/[\w-]+\)\s*$/i, '').trim();
}

/**
 * Why Google sign-in did not happen, in the user's words; null when they simply closed the window.
 * Matched on the message text so this file needs no Firebase import.
 */
export function signInProblem(reason: string): string | null {
  if (/popup-closed|cancelled-popup|user-cancel/i.test(reason)) return null;
  if (/popup-blocked/i.test(reason)) {
    return 'The browser blocked the sign-in window. Allow pop-ups for this page, then try again.';
  }
  if (/network/i.test(reason)) {
    return 'Sign-in needs a connection, and the network did not answer. You can keep practicing as a guest and try again later.';
  }
  // The backend words its own failures as a sentence about sign-in; anything else gets a lead-in.
  const plain = withoutCode(reason) || 'something went wrong';
  const said = /sign-in/i.test(plain) ? plain : `Sign-in did not finish: ${plain}`;
  return `${said}. You can keep practicing as a guest and try again later.`;
}

/** Why sign-out did not happen, in the user's words. Same matching as signInProblem. */
export function signOutProblem(reason: string): string {
  if (/network/i.test(reason)) {
    return 'Sign-out needs a connection, and the network did not answer. Try again when you are back online.';
  }
  const plain = withoutCode(reason) || 'something went wrong';
  return /sign-out/i.test(plain) ? `${plain}. Try again.` : `Sign-out did not finish (${plain}). Try again.`;
}

const SYNC_NOTE = 'Syncs your scores and session details such as the problem title and date. Transcripts and code are not synced.';

function Account({ backend }: { backend: AuthBackend }) {
  const [user, rereadUser] = useBackendUser(backend);
  // Re-read after each call: the change event is the backend's job, but the label must not depend on it.
  const signIn = useAsyncAction(async () => { await backend.signInWithGoogle(); rereadUser(); });
  const signOut = useAsyncAction(async () => { await backend.signOut(); rereadUser(); });
  const signedIn = user !== null && !user.anonymous;
  const signInError = signIn.error === null ? null : signInProblem(signIn.error);

  return (
    <div className="setup-account">
      <span className="muted setup-account-state">
        {signedIn ? `Signed in as ${user.name ?? 'your Google account'}` : 'Practicing as a guest'}
      </span>
      {signedIn ? (
        <BusyButton className="small ghost" busy={signOut.busy} busyLabel="Signing out…" onClick={() => { void signOut.run(); }}>
          Sign out
        </BusyButton>
      ) : (
        <BusyButton
          className="small"
          busy={signIn.busy}
          busyLabel="Waiting for Google…"
          title={SYNC_NOTE}
          onClick={() => { void signIn.run(); }}
        >
          Sign in with Google to sync your history
        </BusyButton>
      )}
      {signInError && !signedIn && <Notice tone="error">{signInError}</Notice>}
      {signOut.error && signedIn && (
        <Notice tone="error">{signOutProblem(signOut.error)}</Notice>
      )}
    </div>
  );
}

interface SetupHeaderProps {
  backend: AuthBackend;
  onHistory(): void;
  /**
   * False once it is known that this browser or device cannot run the on-device model. The product
   * line then drops "lives on your laptop": here the interviewer runs in the cloud.
   */
  onLaptop: boolean;
}

export function SetupHeader({ backend, onHistory, onLaptop }: SetupHeaderProps) {
  return (
    <header className="appbar setup-header">
      <h1 className="logo">Speak<span>through</span></h1>
      <p className="setup-tagline muted">
        Practice coding interviews out loud, in English, with an AI interviewer{onLaptop ? ' that lives on your laptop' : ''}.
      </p>
      <span className="spacer" />
      <button type="button" className="btn small ghost" onClick={onHistory}>History</button>
      <Account backend={backend} />
    </header>
  );
}
