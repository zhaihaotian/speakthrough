// Shared by the room's tests: spy actions and a render helper. (The CodeMirror stand-in lives in
// codeMirrorMock.ts: a mock factory must not import the module that imports the mocked one.)

import { render } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { vi } from 'vitest';
import type { Mock } from 'vitest';
import type { SessionActions, SessionView, SpeechEngine } from '@/contracts';
import type { PermissionAnswer, PermissionsLike } from '@/ui/components/permissions';
import { RoomView } from './RoomView';

export type SpyActions = { [K in keyof SessionActions]: Mock<SessionActions[K]> };

/** One spy per action, made on first use; start and run resolve. */
export function spyActions(): SpyActions {
  const spies: Record<string, Mock> = {
    start: vi.fn(() => Promise.resolve()),
    run: vi.fn(() => Promise.resolve()),
  };
  return new Proxy(spies, {
    get(target, key: string) {
      target[key] ??= vi.fn();
      return target[key];
    },
  }) as unknown as SpyActions;
}

export interface RoomHarness extends RenderResult {
  actions: SpyActions;
  onLeave: Mock<() => void>;
  /** Re-renders the same room with another view, as the store would. */
  show(view: SessionView): void;
}

export interface RenderRoomOptions {
  actions?: SpyActions;
  /** The browser's microphone permission source. Default: none, so the room sees 'unknown'. */
  permissions?: PermissionsLike | null;
  speechEngine?: SpeechEngine | null;
}

export function renderRoom(view: SessionView, opts: RenderRoomOptions = {}): RoomHarness {
  const actions = opts.actions ?? spyActions();
  const permissions = opts.permissions ?? null;
  const onLeave = vi.fn<() => void>();
  const ui = (v: SessionView) => (
    <RoomView view={v} actions={actions} onLeave={onLeave} permissions={permissions} speechEngine={opts.speechEngine ?? null} />
  );
  const result = render(ui(view));
  return { ...result, actions, onLeave, show: (next) => result.rerender(ui(next)) };
}

export interface FakePermissions extends PermissionsLike {
  /** Changes the state and fires `change`, as the browser does when the user answers the question. */
  set(state: PermissionAnswer): void;
  /** Listeners still attached to the status object. */
  listeners(): number;
}

/** A stand-in for `navigator.permissions` that answers the microphone query with `initial`. */
export function fakePermissions(initial: PermissionAnswer): FakePermissions {
  const listeners = new Set<() => void>();
  const status = {
    state: initial as string,
    addEventListener: (_type: 'change', cb: () => void) => { listeners.add(cb); },
    removeEventListener: (_type: 'change', cb: () => void) => { listeners.delete(cb); },
  };
  return {
    query: () => Promise.resolve(status),
    set(state) {
      status.state = state;
      for (const cb of [...listeners]) cb();
    },
    listeners: () => listeners.size,
  };
}

/** The text a user would read, without the stand-in editor's content. */
export function visibleText(container: HTMLElement): string {
  const clone = container.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('textarea').forEach((el) => el.remove());
  return clone.textContent ?? '';
}
