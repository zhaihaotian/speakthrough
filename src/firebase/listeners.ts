// A small change-notification list for the backend's routing and user state.

export interface Log {
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface Listeners<T> {
  add(cb: (value: T) => void): () => void;
  emit(value: T): void;
}

export function createListeners<T>(log: Log): Listeners<T> {
  // One entry per subscription, so the same function can subscribe twice and leave once.
  const entries = new Set<{ cb: (value: T) => void }>();
  return {
    add(cb) {
      const entry = { cb };
      entries.add(entry);
      return () => { entries.delete(entry); };
    },
    emit(value) {
      for (const entry of [...entries]) {
        try {
          entry.cb(value);
        } catch (err) {
          // A broken subscriber must not stop the sign-in or config update that is notifying.
          log.error('[firebase] a subscriber threw', err);
        }
      }
    },
  };
}

/** The SDK's error code ('auth/popup-blocked', 'permission-denied'), or '' when there is none. */
export function codeOf(err: unknown): string {
  const code = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : '';
}

/** A short description of an error for the console: its code when it has one, else its message. */
export function describeError(err: unknown): string {
  return codeOf(err) || (err instanceof Error ? err.message : String(err));
}
