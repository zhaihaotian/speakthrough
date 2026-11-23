// Composition for the browser: the real SDK adapter plus the build-time environment.

import type { Backend, CreateBackend } from '@/contracts';
import { createBackendWith } from './backend';
import { FIREBASE_CONFIG, PLACEHOLDER_SITE_KEY, resolveAppCheck } from './config';
import { createFirebasePort } from './sdk';

let instance: Backend | null = null;

/**
 * One Backend per page. A Firebase app is a page-wide singleton anyway, and React StrictMode
 * builds the service bundle twice in development: both builds must share one sign-in and one
 * Firestore instance.
 */
export const createBackend: CreateBackend = () => {
  if (instance) return instance;

  const appCheck = resolveAppCheck({
    dev: import.meta.env.DEV,
    // Read the token only inside the DEV branch: a production build then drops the whole
    // expression, so the value cannot end up in dist/ (scripts/check-dist.mjs verifies that).
    debugToken: import.meta.env.DEV ? import.meta.env.VITE_APPCHECK_DEBUG_TOKEN : undefined,
    siteKey: import.meta.env.VITE_RECAPTCHA_ENTERPRISE_KEY,
  });
  if (!import.meta.env.DEV && appCheck.siteKey === PLACEHOLDER_SITE_KEY) {
    console.warn('[firebase] VITE_RECAPTCHA_ENTERPRISE_KEY was not set for this build: App Check cannot attest, so cloud AI calls will be refused.');
  }

  instance = createBackendWith({
    port: createFirebasePort(),
    config: FIREBASE_CONFIG,
    appCheck,
    dev: import.meta.env.DEV,
    online: () => navigator.onLine,
    onOnline: (cb) => {
      window.addEventListener('online', cb);
      return () => window.removeEventListener('online', cb);
    },
  });
  return instance;
};
