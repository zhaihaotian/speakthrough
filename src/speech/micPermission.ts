// What the browser says about the microphone permission, and when that changes. The recogniser
// itself only reports a refusal ('not-allowed'); it never says that the prompt is still open, or
// that the user allowed the microphone later in the address bar. The Permissions API does.

export type MicPermission = 'granted' | 'denied' | 'prompt' | 'unknown';

/** The slice of PermissionStatus this module uses. A real one fits; tests pass a fake. */
export interface PermissionStatusLike {
  readonly state: string;
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
}

interface PermissionsLike {
  query(descriptor: { name: string }): Promise<PermissionStatusLike>;
}

/** Asks the Permissions API about the microphone. null when this browser cannot say. */
export function queryMicPermission(): Promise<PermissionStatusLike | null> {
  try {
    const permissions = (globalThis as { navigator?: { permissions?: PermissionsLike } }).navigator?.permissions;
    if (!permissions || typeof permissions.query !== 'function') return Promise.resolve(null);
    // Browsers that do not know the name reject with a TypeError.
    return permissions.query({ name: 'microphone' }).then((status) => status ?? null, () => null);
  } catch {
    return Promise.resolve(null);
  }
}

function toPermission(state: unknown): MicPermission {
  return state === 'granted' || state === 'denied' || state === 'prompt' ? state : 'unknown';
}

export interface MicPermissionWatch {
  /** The browser's answer right now. 'unknown' before it has answered, when it cannot, and when not watching. */
  readonly state: MicPermission;
  /** Starts watching. Calling it again while watching does nothing. */
  watch(): void;
  /** Stops watching: no callback after this. */
  unwatch(): void;
}

/**
 * Watches the microphone permission. `onChange` runs when the user changes the answer (in the
 * prompt, the address bar or the site settings), never for the first answer.
 */
export function watchMicPermission(
  query: () => Promise<PermissionStatusLike | null>,
  onChange: (state: MicPermission) => void,
): MicPermissionWatch {
  let status: PermissionStatusLike | null = null;
  let watching = false;
  let generation = 0;

  const listener = (): void => {
    if (!status) return;
    const next = toPermission(status.state);
    if (next !== 'unknown') onChange(next);
  };

  return {
    get state() {
      try {
        return status ? toPermission(status.state) : 'unknown';
      } catch {
        return 'unknown';
      }
    },

    watch() {
      if (watching) return;
      watching = true;
      const gen = ++generation;
      let asked: Promise<PermissionStatusLike | null>;
      try {
        asked = query();
      } catch {
        return;
      }
      asked.then((answer) => {
        // Stopped (or stopped and started again) while the browser was answering.
        if (gen !== generation || !answer) return;
        status = answer;
        answer.addEventListener('change', listener);
      }).catch(() => {
        // Without the Permissions API the recogniser's own events are all there is.
      });
    },

    unwatch() {
      watching = false;
      generation += 1;
      const old = status;
      status = null;
      try {
        old?.removeEventListener('change', listener);
      } catch {
        // Nothing left to detach from.
      }
    },
  };
}
