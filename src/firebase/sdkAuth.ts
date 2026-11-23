// Firebase Authentication adapter (see sdk.ts for the rules these adapter files follow).

import type { FirebaseApp, FirebaseError } from 'firebase/app';
import {
  getAuth, GoogleAuthProvider, linkWithPopup, onAuthStateChanged, signInAnonymously, signInWithCredential,
  signInWithPopup, signOut,
} from 'firebase/auth';
import type { Auth, User } from 'firebase/auth';
import type { AuthPort, PortUser } from './port';

function toPortUser(user: User | null): PortUser | null {
  if (!user) return null;
  // After linking, the top-level profile of a formerly anonymous user can still be empty; the
  // name then lives on the linked provider's entry.
  const linked = user.providerData.find((info) => info.displayName || info.email);
  return {
    uid: user.uid,
    anonymous: user.isAnonymous,
    // `||`, not `??`: an empty display name is no name.
    name: user.displayName || linked?.displayName || user.email || linked?.email || null,
  };
}

function googleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  // Always offer the account chooser, so a shared computer does not silently reuse an account.
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

export function createAuthPort(app: () => FirebaseApp): AuthPort {
  let handle: Auth | null = null;
  const auth = (): Auth => (handle ??= getAuth(app()));

  return {
    ready: () => auth().authStateReady(),
    currentUser: () => toPortUser(auth().currentUser),
    onUser: (cb) => onAuthStateChanged(auth(), (user) => cb(toPortUser(user))),

    async signInAnonymously() {
      await signInAnonymously(auth());
    },

    async linkWithGoogle() {
      const user = auth().currentUser;
      if (!user) throw new Error('There is no signed-in user to link');
      await linkWithPopup(user, googleProvider());
    },

    async signInWithGoogle() {
      await signInWithPopup(auth(), googleProvider());
    },

    async signInWithLinkError(error) {
      const credential = GoogleAuthProvider.credentialFromError(error as FirebaseError);
      if (!credential) throw error;
      await signInWithCredential(auth(), credential);
    },

    signOut: () => signOut(auth()),
  };
}
