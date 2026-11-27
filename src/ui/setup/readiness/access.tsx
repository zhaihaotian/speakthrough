// What Setup asks the browser itself: its permission answers, and the microphone (inside a click).
// One object behind a context, so tests and the demo page answer instead of the real browser.

import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { browserPermissions } from '@/ui/components/permissions';
import type { PermissionsLike } from '@/ui/components/permissions';

/** How asking for the microphone ended. */
export type MicRequest = 'granted' | 'denied' | 'missing' | 'failed';

export interface DeviceAccess {
  permissions: PermissionsLike | null;
  /** Asks for the microphone and lets it go again. Call it inside the click: Chrome asks only then. */
  requestMicrophone(): Promise<MicRequest>;
}

function failure(err: unknown): MicRequest {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing';
  return 'failed';
}

function requestBrowserMicrophone(): Promise<MicRequest> {
  const devices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  if (!devices || typeof devices.getUserMedia !== 'function') return Promise.resolve('missing');
  try {
    // The first statement of the click: nothing may be awaited before Chrome is asked.
    return devices.getUserMedia({ audio: true }).then((stream) => {
      for (const track of stream.getTracks()) track.stop();
      return 'granted' as const;
    }, failure);
  } catch (err) {
    return Promise.resolve(failure(err));
  }
}

let browser: DeviceAccess | null = null;

function browserAccess(): DeviceAccess {
  browser ??= { permissions: browserPermissions(), requestMicrophone: requestBrowserMicrophone };
  return browser;
}

const AccessContext = createContext<DeviceAccess | null>(null);

export function DeviceAccessProvider({ access, children }: { access: DeviceAccess; children: ReactNode }) {
  return <AccessContext.Provider value={access}>{children}</AccessContext.Provider>;
}

export function useDeviceAccess(): DeviceAccess {
  return useContext(AccessContext) ?? browserAccess();
}
