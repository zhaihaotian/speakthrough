// A hand-driven stand-in for the PermissionStatus of the microphone.

import type { PermissionStatusLike } from '../micPermission';

export class FakePermission implements PermissionStatusLike {
  private readonly listeners = new Set<() => void>();

  constructor(public state: 'granted' | 'denied' | 'prompt' = 'prompt') {}

  addEventListener(_type: 'change', listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: 'change', listener: () => void): void {
    this.listeners.delete(listener);
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  /** The user answers the prompt, or changes the setting in the address bar. */
  set(state: 'granted' | 'denied' | 'prompt'): void {
    this.state = state;
    for (const listener of [...this.listeners]) listener();
  }
}
