// What the browser says about the microphone permission. The session view has one "off" for a
// microphone that has not started, whether the permission question is still open, was closed or
// was answered "Block"; the instruction to show differs, and only the Permissions API knows which.
// Read-only: the room never asks for the permission itself (the session does, from the Start click).

import { useEffect, useState } from 'react';
import type { MicPermission } from './micText';

interface PermissionStatusLike {
  readonly state: string;
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
}

/** The part of `navigator.permissions` the room uses, so tests can hand in a fake. */
export interface PermissionsLike {
  query(descriptor: { name: 'microphone' }): Promise<PermissionStatusLike>;
}

export function browserPermissions(): PermissionsLike | null {
  if (typeof navigator === 'undefined') return null;
  // The cast narrows the descriptor to the one name asked for here.
  const permissions = navigator.permissions as PermissionsLike | undefined;
  return permissions && typeof permissions.query === 'function' ? permissions : null;
}

function toPermission(state: string): MicPermission {
  return state === 'granted' || state === 'prompt' || state === 'denied' ? state : 'unknown';
}

/**
 * Reports the microphone permission now and on every change. Returns the function that stops it.
 * A browser that cannot answer (no Permissions API, or it does not know "microphone") reports
 * nothing, which leaves the caller at 'unknown'.
 */
export function watchMicPermission(permissions: PermissionsLike | null, onChange: (permission: MicPermission) => void): () => void {
  if (!permissions) return () => undefined;
  let stopped = false;
  let status: PermissionStatusLike | null = null;
  const report = () => {
    if (!stopped && status) onChange(toPermission(status.state));
  };

  let query: Promise<PermissionStatusLike>;
  try {
    query = Promise.resolve(permissions.query({ name: 'microphone' }));
  } catch {
    return () => undefined;
  }
  query.then(
    (answer) => {
      // Stopped while the browser was still answering: do not leave a listener behind.
      if (stopped) return;
      status = answer;
      answer.addEventListener('change', report);
      report();
    },
    () => undefined,
  );

  return () => {
    stopped = true;
    status?.removeEventListener('change', report);
    status = null;
  };
}

/**
 * A source that always answers `state`. For the demo scenes: what they show must not depend on
 * whether the reviewer's own browser happens to have allowed the microphone.
 */
export function fixedPermissions(state: MicPermission): PermissionsLike {
  const status: PermissionStatusLike = { state, addEventListener: () => undefined, removeEventListener: () => undefined };
  return { query: () => Promise.resolve(status) };
}

/** The current microphone permission; 'unknown' until the browser answers, and when it cannot. */
export function useMicPermission(permissions: PermissionsLike | null): MicPermission {
  const [permission, setPermission] = useState<MicPermission>('unknown');
  useEffect(() => {
    setPermission('unknown');
    return watchMicPermission(permissions, setPermission);
  }, [permissions]);
  return permission;
}
