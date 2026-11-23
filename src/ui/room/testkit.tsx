// Shared by the room's tests: spy actions and a render helper. (The CodeMirror stand-in lives in
// codeMirrorMock.ts: a mock factory must not import the module that imports the mocked one.)

import { render } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { vi } from 'vitest';
import type { Mock } from 'vitest';
import type { SessionActions, SessionView } from '@/contracts';
import { RoomView } from './RoomView';

export type SpyActions = { [K in keyof SessionActions]: Mock<SessionActions[K]> };

export function spyActions(): SpyActions {
  return {
    start: vi.fn(() => Promise.resolve()),
    setCode: vi.fn(),
    run: vi.fn(() => Promise.resolve()),
    addCustomInput: vi.fn(),
    removeCustomInput: vi.fn(),
    done: vi.fn(),
    ask: vi.fn(),
    say: vi.fn(),
    replay: vi.fn(),
    zhBegin: vi.fn(),
    zhEnd: vi.fn(),
    zhText: vi.fn(),
    toggleMic: vi.fn(),
    setVoiceMuted: vi.fn(),
    end: vi.fn(),
    confirmReport: vi.fn(),
    declineReport: vi.fn(),
    retryReport: vi.fn(),
    setDebug: vi.fn(),
    dispose: vi.fn(),
  };
}

export interface RoomHarness extends RenderResult {
  actions: SpyActions;
  onLeave: Mock<() => void>;
  /** Re-renders the same room with another view, as the store would. */
  show(view: SessionView): void;
}

export function renderRoom(view: SessionView, actions: SpyActions = spyActions()): RoomHarness {
  const onLeave = vi.fn<() => void>();
  const result = render(<RoomView view={view} actions={actions} onLeave={onLeave} />);
  return {
    ...result,
    actions,
    onLeave,
    show: (next) => result.rerender(<RoomView view={next} actions={actions} onLeave={onLeave} />),
  };
}

/** The text a user would read, without the stand-in editor's content. */
export function visibleText(container: HTMLElement): string {
  const clone = container.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('textarea').forEach((el) => el.remove());
  return clone.textContent ?? '';
}
