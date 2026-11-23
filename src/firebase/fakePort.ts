// Test double for FirebasePort: an in-memory Firebase that records what was asked of it.
// Used only by the unit tests in this folder.

import type { AppCheckSetup, FirebasePort, FirebaseWebConfig, PortUser, StoredDoc } from './port';

export class FakeAuthError extends Error {
  constructor(readonly code: string) {
    super(`Firebase: Error (${code}).`);
  }
}

export interface FakePort extends FirebasePort {
  /** Every port call, in order: 'startApp', 'auth.signInAnonymously', 'store.setSummary:u1/s1', ... */
  calls: string[];
  ai: { kind: string };
  config: FirebaseWebConfig | null;
  appCheck: AppCheckSetup | null;

  /** Remote Config: the value saved by an earlier visit, and the value on the server. */
  cachedValue: string | Error;
  serverValue: string | Error;
  fetchOptions: { minimumFetchIntervalMs: number; fetchTimeoutMs: number }[];

  /** Auth: change the signed-in user as the SDK would, firing the auth-state event. */
  emitUser(user: PortUser | null): void;
  /** The user the SDK holds right now (set directly to model "restored, no event yet"). */
  user: PortUser | null;
  userListenerCount(): number;
  /** Resolve the auth "ready" gate (open by default). */
  holdReady(): () => void;
  /** What the next Google popup does: sign in / link as this user, or fail with this error. */
  google: PortUser | Error;
  /** The existing account that a failed link can switch to; null = the error carries no credential. */
  existingGoogleUser: PortUser | null;
  failures: Partial<Record<'startApp' | 'startAppCheck' | 'startAi' | 'onUser' | 'signInAnonymously' | 'signOut', Error>>;

  /** App Check: what a token request does. 'pending' never settles (a reCAPTCHA script that cannot load). */
  appCheckToken: 'ok' | 'pending' | Error;

  /** Firestore: documents by `${uid}/${id}`, plus switches for failure and hanging. */
  docs: Map<string, Record<string, unknown>>;
  profiles: Map<string, Record<string, unknown>>;
  /** 'ok' settles at once; 'pending' never settles (offline: queued, not yet confirmed). */
  writes: 'ok' | 'pending' | 'reject' | 'throw';
  serverRead: 'ok' | 'pending' | 'reject';
  cacheRead: 'ok' | 'reject';
  /** What the device cache holds; defaults to the same documents as the server. */
  cachedDocs: Map<string, Record<string, unknown>> | null;
  listCalls: { uid: string; max: number; source: 'default' | 'cache' }[];
}

function listFor(docs: Map<string, Record<string, unknown>>, uid: string, max: number): StoredDoc[] {
  return [...docs.entries()]
    .filter(([key]) => key.startsWith(`${uid}/`))
    .map(([key, data]) => ({ id: key.slice(uid.length + 1), data }))
    .sort((a, b) => Number(b.data.startedAt) - Number(a.data.startedAt))
    .slice(0, max);
}

export function createFakePort(): FakePort {
  const userListeners = new Set<(user: PortUser | null) => void>();
  let ready: Promise<void> = Promise.resolve();
  const never = new Promise<never>(() => {});

  const port: FakePort = {
    calls: [],
    ai: { kind: 'fake AI instance' },
    config: null,
    appCheck: null,
    cachedValue: '',
    serverValue: '',
    fetchOptions: [],
    user: null,
    google: { uid: 'google-1', anonymous: false, name: 'Ada Lovelace' },
    existingGoogleUser: null,
    failures: {},
    appCheckToken: 'ok',
    docs: new Map(),
    profiles: new Map(),
    writes: 'ok',
    serverRead: 'ok',
    cacheRead: 'ok',
    cachedDocs: null,
    listCalls: [],

    emitUser(user) {
      port.user = user;
      for (const cb of [...userListeners]) cb(user);
    },
    userListenerCount: () => userListeners.size,
    holdReady() {
      let release = (): void => {};
      ready = new Promise<void>((resolve) => { release = resolve; });
      return release;
    },

    startApp(config) {
      port.calls.push('startApp');
      if (port.failures.startApp) throw port.failures.startApp;
      port.config = config;
    },
    startAppCheck(setup) {
      port.calls.push('startAppCheck');
      if (port.failures.startAppCheck) throw port.failures.startAppCheck;
      port.appCheck = setup;
    },
    startAi() {
      port.calls.push('startAi');
      if (port.failures.startAi) throw port.failures.startAi;
      return port.ai;
    },
    issueAppCheckToken() {
      port.calls.push('issueAppCheckToken');
      if (port.appCheckToken === 'pending') return never;
      return port.appCheckToken === 'ok' ? Promise.resolve() : Promise.reject(port.appCheckToken);
    },

    remoteConfig: {
      async cached(key) {
        port.calls.push(`remoteConfig.cached:${key}`);
        if (port.cachedValue instanceof Error) throw port.cachedValue;
        return port.cachedValue;
      },
      async fetch(key, options) {
        port.calls.push(`remoteConfig.fetch:${key}`);
        port.fetchOptions.push(options);
        if (port.serverValue instanceof Error) throw port.serverValue;
        return port.serverValue;
      },
    },

    auth: {
      ready: () => ready,
      currentUser: () => port.user,
      onUser(cb) {
        port.calls.push('auth.onUser');
        if (port.failures.onUser) throw port.failures.onUser;
        userListeners.add(cb);
        return () => { userListeners.delete(cb); };
      },
      async signInAnonymously() {
        port.calls.push('auth.signInAnonymously');
        if (port.failures.signInAnonymously) throw port.failures.signInAnonymously;
        port.emitUser({ uid: 'anon-1', anonymous: true, name: null });
      },
      async linkWithGoogle() {
        port.calls.push('auth.linkWithGoogle');
        if (port.google instanceof Error) throw port.google;
        if (!port.user) throw new Error('no user to link');
        // Linking keeps the uid and fires no auth-state event.
        port.user = { uid: port.user.uid, anonymous: false, name: port.google.name };
      },
      async signInWithGoogle() {
        port.calls.push('auth.signInWithGoogle');
        if (port.google instanceof Error) throw port.google;
        port.emitUser(port.google);
      },
      async signInWithLinkError(error) {
        port.calls.push('auth.signInWithLinkError');
        if (!port.existingGoogleUser) throw error;
        port.emitUser(port.existingGoogleUser);
      },
      async signOut() {
        port.calls.push('auth.signOut');
        if (port.failures.signOut) throw port.failures.signOut;
        port.emitUser(null);
      },
    },

    store: {
      setProfile(uid, profile) {
        port.calls.push(`store.setProfile:${uid}`);
        if (port.writes === 'throw') throw new Error('invalid document reference');
        if (port.writes === 'reject') return Promise.reject(new FakeAuthError('permission-denied'));
        port.profiles.set(uid, { ...profile });
        return port.writes === 'pending' ? never : Promise.resolve();
      },
      setSummary(uid, id, data) {
        port.calls.push(`store.setSummary:${uid}/${id}`);
        if (port.writes === 'throw') throw new Error('invalid document reference');
        if (port.writes === 'reject') return Promise.reject(new FakeAuthError('permission-denied'));
        // Like the real cache: the write is visible locally at once, confirmed or not.
        port.docs.set(`${uid}/${id}`, data);
        return port.writes === 'pending' ? never : Promise.resolve();
      },
      listSummaries(uid, max, source) {
        port.calls.push(`store.listSummaries:${uid}:${source}`);
        port.listCalls.push({ uid, max, source });
        if (source === 'cache') {
          if (port.cacheRead === 'reject') return Promise.reject(new FakeAuthError('unavailable'));
          return Promise.resolve(listFor(port.cachedDocs ?? port.docs, uid, max));
        }
        if (port.serverRead === 'pending') return never;
        if (port.serverRead === 'reject') return Promise.reject(new FakeAuthError('unavailable'));
        return Promise.resolve(listFor(port.docs, uid, max));
      },
      deleteSummary(uid, id) {
        port.calls.push(`store.deleteSummary:${uid}/${id}`);
        if (port.writes === 'throw') throw new Error('invalid document reference');
        if (port.writes === 'reject') return Promise.reject(new FakeAuthError('permission-denied'));
        // Like the real cache: gone locally at once, confirmed or not. A missing document is fine.
        port.docs.delete(`${uid}/${id}`);
        port.cachedDocs?.delete(`${uid}/${id}`);
        return port.writes === 'pending' ? never : Promise.resolve();
      },
    },
  };
  return port;
}
