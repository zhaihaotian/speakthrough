// Public web configuration of the Firebase project `speakthrough-ce8dc` (the same values as
// firebase-web-config.json at the repository root; a test keeps the two in step). These identify
// the project to Google's servers and are not secrets: access is guarded by App Check and by the
// Firestore rules, not by hiding this object.

import type { FirebaseWebConfig } from './port';

export const FIREBASE_CONFIG: FirebaseWebConfig = {
  apiKey: 'AIzaSyCmU6RO3bEmiZYGyVxDFAcmScW5f9OKIqg',
  authDomain: 'speakthrough-ce8dc.firebaseapp.com',
  projectId: 'speakthrough-ce8dc',
  storageBucket: 'speakthrough-ce8dc.firebasestorage.app',
  messagingSenderId: '672549322191',
  appId: '1:672549322191:web:a4f5f584c6a36b9f0fe6ba',
};

/**
 * Site key used when none is configured. App Check then only works with a debug token, which is
 * the local-development setup; a hosted build must set VITE_RECAPTCHA_ENTERPRISE_KEY.
 */
export const PLACEHOLDER_SITE_KEY = 'debug-only-placeholder';

export interface AppCheckEnv {
  dev: boolean;
  /** import.meta.env.VITE_APPCHECK_DEBUG_TOKEN (only ever read in a dev build). */
  debugToken: unknown;
  /** import.meta.env.VITE_RECAPTCHA_ENTERPRISE_KEY */
  siteKey: unknown;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** Turns the build-time environment into the App Check setup. A debug token never leaves dev. */
export function resolveAppCheck(env: AppCheckEnv): { debugToken: string | true | null; siteKey: string } {
  return {
    debugToken: env.dev ? nonEmpty(env.debugToken) ?? true : null,
    siteKey: nonEmpty(env.siteKey) ?? PLACEHOLDER_SITE_KEY,
  };
}
