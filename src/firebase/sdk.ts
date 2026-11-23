// The Firebase SDK adapter: app, App Check, AI Logic and Remote Config. Together with sdkAuth.ts
// and sdkStore.ts this is the only code in this folder that imports `firebase/*`. It forwards
// calls and holds SDK handles; every decision is made in backend.ts and its stores, which the
// unit tests drive with a fake port.

import { getAI, GoogleAIBackend } from 'firebase/ai';
import { initializeApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { ensureInitialized, fetchAndActivate, getRemoteConfig, getString, isSupported } from 'firebase/remote-config';
import type { RemoteConfig } from 'firebase/remote-config';
import type { FirebasePort, RemoteConfigPort } from './port';
import { createAuthPort } from './sdkAuth';
import { createStorePort } from './sdkStore';

function createRemoteConfigPort(app: () => FirebaseApp): RemoteConfigPort {
  let handle: Promise<RemoteConfig> | null = null;
  const remoteConfig = (): Promise<RemoteConfig> => {
    handle ??= isSupported().then((supported) => {
      if (!supported) throw new Error('Remote Config is not supported in this browser');
      return getRemoteConfig(app());
    });
    return handle;
  };

  return {
    async cached(key) {
      const rc = await remoteConfig();
      // Loads what an earlier visit activated; no network involved.
      await ensureInitialized(rc);
      return getString(rc, key);
    },
    async fetch(key, options) {
      const rc = await remoteConfig();
      rc.settings.minimumFetchIntervalMillis = options.minimumFetchIntervalMs;
      rc.settings.fetchTimeoutMillis = options.fetchTimeoutMs;
      await fetchAndActivate(rc);
      return getString(rc, key);
    },
  };
}

export function createFirebasePort(): FirebasePort {
  let app: FirebaseApp | null = null;
  const requireApp = (): FirebaseApp => {
    if (!app) throw new Error('Firebase has not been started');
    return app;
  };

  return {
    startApp(config) {
      // Same options as an earlier call (hot reload) returns the existing app.
      app = initializeApp(config);
    },

    startAppCheck(setup) {
      if (setup.debugToken !== null) {
        // Read once by initializeAppCheck(), so it has to be in place before that call.
        (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean })
          .FIREBASE_APPCHECK_DEBUG_TOKEN = setup.debugToken;
      }
      initializeAppCheck(requireApp(), {
        provider: new ReCaptchaEnterpriseProvider(setup.siteKey),
        isTokenAutoRefreshEnabled: true,
      });
    },

    startAi() {
      // Limited-use tokens: without them the protected models answer 403.
      return getAI(requireApp(), { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });
    },

    remoteConfig: createRemoteConfigPort(requireApp),
    auth: createAuthPort(requireApp),
    store: createStorePort(requireApp),
  };
}
