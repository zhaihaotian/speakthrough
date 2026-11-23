// The seam between the backend logic and the Firebase SDK. sdk.ts implements this with real
// `firebase/*` calls; tests implement it with fakes. No Firebase import here.

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export interface AppCheckSetup {
  /**
   * Development only: the registered debug token, or `true` to let the SDK make one up and print
   * it. `null` in a production build: real attestation through reCAPTCHA Enterprise.
   */
  debugToken: string | true | null;
  /** reCAPTCHA Enterprise site key (public). */
  siteKey: string;
}

export interface PortUser {
  uid: string;
  anonymous: boolean;
  name: string | null;
}

export interface StoredDoc {
  id: string;
  data: Record<string, unknown>;
}

export interface RemoteConfigPort {
  /** The value activated on an earlier visit ('' when there is none). */
  cached(key: string): Promise<string>;
  /** Fetches (respecting the minimum interval), activates, and returns the active value. */
  fetch(key: string, options: { minimumFetchIntervalMs: number; fetchTimeoutMs: number }): Promise<string>;
}

export interface AuthPort {
  /** Resolves once the user saved by an earlier visit (if any) has been restored. */
  ready(): Promise<void>;
  currentUser(): PortUser | null;
  /** Fires on sign-in and sign-out (not when an account is linked: read currentUser() after that). */
  onUser(cb: (user: PortUser | null) => void): () => void;
  signInAnonymously(): Promise<void>;
  /** Links Google to the current (anonymous) user through a popup; the uid stays the same. */
  linkWithGoogle(): Promise<void>;
  signInWithGoogle(): Promise<void>;
  /**
   * After linkWithGoogle() failed because that Google account already exists: signs in to it
   * with the credential the error carries. Rejects when the error carries none.
   */
  signInWithLinkError(error: unknown): Promise<void>;
  signOut(): Promise<void>;
}

export interface StorePort {
  /** users/{uid}. The adapter adds the server timestamp. */
  setProfile(uid: string, profile: { anonymous: boolean }): Promise<void>;
  /** users/{uid}/sessions/{id}, replacing the whole document. Settles when the server has it. */
  setSummary(uid: string, id: string, data: Record<string, unknown>): Promise<void>;
  /** Newest first. 'cache' reads only what is already on this device. */
  listSummaries(uid: string, max: number, source: 'default' | 'cache'): Promise<StoredDoc[]>;
  /** Deletes users/{uid}/sessions/{id}; deleting a missing document is not an error. Settles when the server has it. */
  deleteSummary(uid: string, id: string): Promise<void>;
}

export interface FirebasePort {
  startApp(config: FirebaseWebConfig): void;
  startAppCheck(setup: AppCheckSetup): void;
  /**
   * Asks App Check for a fresh limited-use token, the kind every cloud AI call needs: one request
   * to the App Check service and none to a model. Resolves when a token was issued, rejects when
   * not (it may also never settle: the caller sets the time limit). The token stays in the adapter.
   */
  issueAppCheckToken(): Promise<void>;
  /** Returns the firebase/ai `AI` instance. */
  startAi(): unknown;
  remoteConfig: RemoteConfigPort;
  auth: AuthPort;
  store: StorePort;
}
