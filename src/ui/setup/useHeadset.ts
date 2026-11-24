import { useEffect, useState } from 'react';
import { headsetInUse } from './headset';
import type { AudioDeviceRow } from './headset';

/** The part of `navigator.mediaDevices` this hook reads; injectable for tests. */
export interface DeviceList {
  enumerateDevices(): Promise<readonly AudioDeviceRow[]>;
  addEventListener?(type: 'devicechange', listener: () => void): void;
  removeEventListener?(type: 'devicechange', listener: () => void): void;
}

/** The part of `navigator.permissions` this hook reads: labels appear once the mic is allowed. */
export interface PermissionWatch {
  query(descriptor: { name: 'microphone' }): Promise<{ onchange: (() => void) | null }>;
}

interface BrowserNavigator {
  mediaDevices?: DeviceList;
  permissions?: PermissionWatch;
}

function browserNavigator(): BrowserNavigator | undefined {
  // The permission name 'microphone' is not in every lib.dom version, hence the narrow local type.
  return (globalThis as { navigator?: BrowserNavigator }).navigator;
}

/**
 * True when the microphone or audio output in use looks like a headset (wave 6, decision 7).
 * Reads the list again when a device is plugged in or out and when the microphone permission
 * changes, because before the permission every label is empty. Any failure means no hint.
 */
export function useHeadset(
  devices: DeviceList | null | undefined = browserNavigator()?.mediaDevices,
  permissions: PermissionWatch | null | undefined = browserNavigator()?.permissions,
): boolean {
  const [headset, setHeadset] = useState(false);
  useEffect(() => {
    if (!devices) return undefined;
    let live = true;
    const read = () => {
      devices.enumerateDevices().then(
        (rows) => { if (live) setHeadset(headsetInUse(rows)); },
        () => { if (live) setHeadset(false); },
      );
    };
    read();
    devices.addEventListener?.('devicechange', read);
    let status: { onchange: (() => void) | null } | null = null;
    let asked: Promise<{ onchange: (() => void) | null }> | undefined;
    try {
      asked = permissions?.query({ name: 'microphone' });
    } catch {
      // Some browsers throw for a permission name they do not know: then only devicechange re-reads.
    }
    asked?.then(
      (found) => {
        if (!live) return;
        status = found;
        found.onchange = read;
      },
      () => {},
    );
    return () => {
      live = false;
      devices.removeEventListener?.('devicechange', read);
      if (status) status.onchange = null;
    };
  }, [devices, permissions]);
  return headset;
}
