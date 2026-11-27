// What the browser says about a permission (the Permissions API), now and on every change.
// Read-only: the microphone is asked for inside a click elsewhere, and the local-network prompt
// appears when a click first reaches the speech server.

import { useEffect, useState } from 'react';

export type PermissionAnswer = 'granted' | 'prompt' | 'denied' | 'unknown';

/**
 * 'loopback-network' (Chrome 145 and later): may this page reach apps on this computer. Never
 * 'local-network-access': querying that name can crash an older Chrome's page, which no try/catch stops.
 */
export type PermissionName = 'microphone' | 'loopback-network';

interface PermissionStatusLike {
  readonly state: string;
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
}

/** The part of `navigator.permissions` used here, so tests and demos can hand in a fake. */
export interface PermissionsLike {
  query(descriptor: { name: PermissionName }): Promise<PermissionStatusLike>;
}

export function browserPermissions(): PermissionsLike | null {
  if (typeof navigator === 'undefined') return null;
  // The cast narrows the descriptor to the names asked for here.
  const permissions = navigator.permissions as PermissionsLike | undefined;
  return permissions && typeof permissions.query === 'function' ? permissions : null;
}

function toAnswer(state: string): PermissionAnswer {
  return state === 'granted' || state === 'prompt' || state === 'denied' ? state : 'unknown';
}

function query(permissions: PermissionsLike, name: PermissionName): Promise<PermissionStatusLike> {
  try {
    return Promise.resolve(permissions.query({ name }));
  } catch (err) {
    return Promise.reject(err);
  }
}

/** The answer right now; 'unknown' when the browser cannot say (no API, or it does not know the name). */
export function askPermission(permissions: PermissionsLike | null, name: PermissionName): Promise<PermissionAnswer> {
  if (!permissions) return Promise.resolve('unknown');
  return query(permissions, name).then((status) => toAnswer(status.state), () => 'unknown');
}

/** Reports the answer now and on every change. Returns the function that stops it. */
export function watchPermission(
  permissions: PermissionsLike | null, name: PermissionName, onChange: (answer: PermissionAnswer) => void,
): () => void {
  if (!permissions) {
    onChange('unknown');
    return () => undefined;
  }
  let stopped = false;
  let status: PermissionStatusLike | null = null;
  const report = () => {
    if (!stopped && status) onChange(toAnswer(status.state));
  };
  query(permissions, name).then(
    (answer) => {
      // Stopped while the browser was still answering: do not leave a listener behind.
      if (stopped) return;
      status = answer;
      answer.addEventListener('change', report);
      report();
    },
    () => { if (!stopped) onChange('unknown'); },
  );
  return () => {
    stopped = true;
    status?.removeEventListener('change', report);
    status = null;
  };
}

/** A source that always gives the same answers. For the demo pages: the reviewer's own browser must not change what they show. */
export function fixedPermissions(answers: Partial<Record<PermissionName, PermissionAnswer>>): PermissionsLike {
  return {
    query: ({ name }) => Promise.resolve({
      state: answers[name] ?? 'unknown', addEventListener: () => undefined, removeEventListener: () => undefined,
    }),
  };
}

/** The permission's answer; null until the browser has answered, 'unknown' when it cannot. */
export function usePermission(permissions: PermissionsLike | null, name: PermissionName): PermissionAnswer | null {
  const [answer, setAnswer] = useState<PermissionAnswer | null>(null);
  useEffect(() => {
    setAnswer(null);
    return watchPermission(permissions, name, setAnswer);
  }, [permissions, name]);
  return answer;
}
