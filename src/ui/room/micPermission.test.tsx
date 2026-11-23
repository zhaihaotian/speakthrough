// @vitest-environment happy-dom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixture } from './fixtures';
import type { MicPermission } from './micText';
import { browserPermissions, watchMicPermission } from './micPermission';
import type { PermissionsLike } from './micPermission';
import { fakePermissions, renderRoom } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(cleanup);

/** Lets the permission query's promise settle. */
async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('watchMicPermission', () => {
  it('reports the state now and on every change, until stopped', async () => {
    const permissions = fakePermissions('prompt');
    const seen: MicPermission[] = [];
    const stop = watchMicPermission(permissions, (p) => seen.push(p));
    expect(seen).toEqual([]);
    await Promise.resolve();
    expect(seen).toEqual(['prompt']);

    permissions.set('granted');
    permissions.set('denied');
    expect(seen).toEqual(['prompt', 'granted', 'denied']);

    stop();
    expect(permissions.listeners()).toBe(0);
    permissions.set('granted');
    expect(seen).toHaveLength(3);
  });

  it('reports nothing and leaves no listener when stopped before the browser answers', async () => {
    const permissions = fakePermissions('granted');
    const onChange = vi.fn();
    const stop = watchMicPermission(permissions, onChange);
    stop();
    await Promise.resolve();
    await Promise.resolve();
    expect(onChange).not.toHaveBeenCalled();
    expect(permissions.listeners()).toBe(0);
  });

  it('stays quiet when the browser has no Permissions API, rejects the query or throws', async () => {
    const onChange = vi.fn();
    watchMicPermission(null, onChange)();
    const rejecting: PermissionsLike = { query: () => Promise.reject(new TypeError('microphone is not a permission name')) };
    const throwing: PermissionsLike = {
      query: () => {
        throw new TypeError('not supported');
      },
    };
    const stopA = watchMicPermission(rejecting, onChange);
    const stopB = watchMicPermission(throwing, onChange);
    await Promise.resolve();
    await Promise.resolve();
    stopA();
    stopB();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('maps a state it does not know to unknown', async () => {
    const odd: PermissionsLike = {
      query: () => Promise.resolve({ state: 'ask-again-later', addEventListener: () => undefined, removeEventListener: () => undefined }),
    };
    const onChange = vi.fn();
    watchMicPermission(odd, onChange);
    await Promise.resolve();
    expect(onChange).toHaveBeenCalledWith('unknown');
  });

  it('finds the browser\'s own Permissions API', () => {
    expect(browserPermissions()).toBe(navigator.permissions);
  });
});

describe('microphone hint in the room', () => {
  const waiting = fixture('micWaiting');

  function pill(): string {
    return document.querySelector('.pill')?.textContent ?? '';
  }
  function hint(): string {
    return document.querySelector('.michint')?.textContent ?? '';
  }

  it('says to allow the microphone while the permission question is open, and stops when it is answered', async () => {
    const permissions = fakePermissions('prompt');
    const { show } = renderRoom(waiting, { permissions });
    await settle();
    expect(pill()).toBe('Mic not allowed yet');
    expect(hint()).toBe('Allow the microphone in the address bar, or type instead.');
    expect(document.querySelector('.michint')?.getAttribute('aria-live')).toBe('polite');
    expect(document.querySelector('.michint')?.getAttribute('title')).toBe(hint());

    // The user clicks Allow: the browser reports it, then the session starts listening.
    act(() => permissions.set('granted'));
    expect(pill()).toBe('Mic off');
    expect(hint()).toBe('Press 🎙 to turn it on, or type instead.');
    show({ ...waiting, mic: 'listening' });
    expect(pill()).toBe('Listening');
    expect(hint()).toBe('');
  });

  it('tells a closed question apart from a blocked microphone', async () => {
    const permissions = fakePermissions('prompt');
    renderRoom({ ...waiting, mic: 'denied' }, { permissions });
    await settle();
    expect(pill()).toBe('Mic not allowed yet');
    expect(hint()).toBe('Press 🎙 to be asked again, or type instead.');

    act(() => permissions.set('denied'));
    expect(pill()).toBe('Microphone blocked');
    expect(hint()).toBe('Allow it in the address bar, then press 🎙. Or type instead.');
  });

  it('shows the hint while the interviewer speaks the opening over an unanswered question', async () => {
    const permissions = fakePermissions('prompt');
    renderRoom({ ...waiting, mic: 'speaking' }, { permissions });
    await settle();
    expect(pill()).toBe('Interviewer speaking');
    expect(hint()).toBe('Allow the microphone in the address bar, or type instead.');
    act(() => permissions.set('granted'));
    expect(hint()).toBe('');
  });

  it('the microphone button stays usable, so the user can be asked again', async () => {
    const { actions } = renderRoom({ ...waiting, mic: 'denied' }, { permissions: fakePermissions('prompt') });
    await settle();
    const button = screen.getByRole('button', { name: 'Microphone off' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    button.click();
    expect(actions.toggleMic).toHaveBeenCalledTimes(1);
  });

  it('shows the waiting line on the getting-ready list, and no hint behind the overlay', async () => {
    const { container } = renderRoom(fixture('preparing'), { permissions: fakePermissions('prompt') });
    await settle();
    expect(container.querySelector('.startsteps')?.textContent).toContain("choose Allow in your browser's question");
    expect(hint()).toBe('');
  });

  it('stops watching the permission when the room goes away', async () => {
    const permissions = fakePermissions('prompt');
    const { unmount } = renderRoom(waiting, { permissions });
    await settle();
    expect(permissions.listeners()).toBe(1);
    unmount();
    expect(permissions.listeners()).toBe(0);
  });

  it('works without a Permissions API: a truthful hint, no claim about a question', () => {
    renderRoom(waiting, { permissions: null });
    expect(pill()).toBe('Mic off');
    expect(hint()).toBe('If your browser asks, allow the microphone. Or type instead.');
  });
});
