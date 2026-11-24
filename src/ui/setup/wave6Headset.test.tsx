// @vitest-environment happy-dom
// Wave 6, lead decision 7 (package ui): a headset should mean "I'm wearing headphones" is ticked.
// Setup shows a one-line hint with a button when the microphone or the audio output in use looks
// like a headset and the box is not ticked. No auto-tick. No permission (empty labels): no hint.
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AudioDeviceRow } from './headset';
import { DEFAULT_SETTINGS } from '@/contracts';
import { HEADSET_HINT, InterviewerOptions } from './InterviewerOptions';
import { flush, renderSetup } from './renderSetup';
import { useHeadset } from './useHeadset';
import type { DeviceList, PermissionWatch } from './useHeadset';

/** A fake `navigator.mediaDevices` whose rows and devicechange the test controls. */
function fakeDevices(initial: readonly AudioDeviceRow[]) {
  let rows = initial;
  const listeners = new Set<() => void>();
  const list: DeviceList = {
    enumerateDevices: () => Promise.resolve(rows),
    addEventListener: (_type, listener) => { listeners.add(listener); },
    removeEventListener: (_type, listener) => { listeners.delete(listener); },
  };
  return {
    list,
    listeners,
    change(next: readonly AudioDeviceRow[]) {
      rows = next;
      for (const listener of listeners) listener();
    },
    set(next: readonly AudioDeviceRow[]) { rows = next; },
  };
}

function fakePermission() {
  const status: { onchange: (() => void) | null } = { onchange: null };
  const watch: PermissionWatch = { query: () => Promise.resolve(status) };
  return { watch, status };
}

const NO_PERMISSION: AudioDeviceRow[] = [
  { kind: 'audioinput', deviceId: 'default', label: '' },
  { kind: 'audiooutput', deviceId: 'default', label: '' },
];
const HEADSET: AudioDeviceRow[] = [
  { kind: 'audioinput', deviceId: 'default', label: 'Default - Headset Microphone (USB)' },
  { kind: 'audiooutput', deviceId: 'default', label: 'Default - Headset Earphone (USB)' },
];
const LAPTOP: AudioDeviceRow[] = [
  { kind: 'audioinput', deviceId: 'default', label: 'Default - Built-in Microphone' },
  { kind: 'audiooutput', deviceId: 'default', label: 'Default - Built-in Speakers' },
];

/** Puts a fake device list on the happy-dom navigator for the Setup screen's own hook. */
function installNavigator(list: DeviceList | undefined) {
  const nav = globalThis.navigator as unknown as Record<string, unknown>;
  const before = Object.getOwnPropertyDescriptor(nav, 'mediaDevices');
  Object.defineProperty(nav, 'mediaDevices', { value: list, configurable: true });
  return () => {
    if (before) Object.defineProperty(nav, 'mediaDevices', before);
    else delete nav.mediaDevices;
  };
}

let restore: (() => void) | null = null;
afterEach(() => {
  cleanup();
  restore?.();
  restore = null;
});

const hint = () => screen.queryByRole('note');
const box = () => screen.getByRole<HTMLInputElement>('checkbox', { name: /I'm wearing headphones/ });

describe('wave 6 decision 7 (ui): the headset hint on Setup', () => {
  it('a headset in use and the box not ticked: one line and a button', async () => {
    restore = installNavigator(fakeDevices(HEADSET).list);
    await renderSetup({ settings: { headphones: false } });
    const note = hint();
    expect(note?.textContent).toContain(HEADSET_HINT);
    expect(HEADSET_HINT).toBe('Your microphone or sound output looks like a headset. With the box ticked, you can talk over the interviewer and it stops to listen.');
  });

  it('no auto-tick: only the button click ticks the box', async () => {
    restore = installNavigator(fakeDevices(HEADSET).list);
    const { controls } = await renderSetup({ settings: { headphones: false } });
    expect(box().checked).toBe(false);
    expect(controls.calls.updateSettings).not.toContainEqual({ headphones: true });
    fireEvent.click(screen.getByRole('button', { name: "Yes, I'm wearing it" }));
    await flush();
    expect(controls.calls.updateSettings).toContainEqual({ headphones: true });
    expect(box().checked).toBe(true);
    expect(hint()).toBeNull();
  });

  it('the box already ticked: no hint', async () => {
    restore = installNavigator(fakeDevices(HEADSET).list);
    await renderSetup({ settings: { headphones: true } });
    expect(hint()).toBeNull();
  });

  it('no microphone permission yet (empty labels): no hint', async () => {
    restore = installNavigator(fakeDevices(NO_PERMISSION).list);
    await renderSetup({ settings: { headphones: false } });
    expect(hint()).toBeNull();
  });

  it('laptop microphone and speakers: no hint', async () => {
    restore = installNavigator(fakeDevices(LAPTOP).list);
    await renderSetup({ settings: { headphones: false } });
    expect(hint()).toBeNull();
  });

  it('no mediaDevices at all (an old or locked-down browser): no hint and no crash', async () => {
    restore = installNavigator(undefined);
    await renderSetup({ settings: { headphones: false } });
    expect(hint()).toBeNull();
  });
});

describe('wave 6 decision 7 (ui): useHeadset re-reads the list', () => {
  it('after the microphone permission is given, the labels appear and the hint can show', async () => {
    const devices = fakeDevices(NO_PERMISSION);
    const permission = fakePermission();
    const { result } = renderHook(() => useHeadset(devices.list, permission.watch));
    await flush();
    expect(result.current).toBe(false);
    devices.set(HEADSET);
    await act(async () => { permission.status.onchange?.(); });
    await flush();
    expect(result.current).toBe(true);
  });

  it('plugging a headset in and out (devicechange)', async () => {
    const devices = fakeDevices(LAPTOP);
    const { result, unmount } = renderHook(() => useHeadset(devices.list, null));
    await flush();
    expect(result.current).toBe(false);
    await act(async () => { devices.change(HEADSET); });
    await flush();
    expect(result.current).toBe(true);
    await act(async () => { devices.change(LAPTOP); });
    await flush();
    expect(result.current).toBe(false);
    unmount();
    expect(devices.listeners.size).toBe(0);
  });

  it('a list that cannot be read means no hint', async () => {
    const list: DeviceList = { enumerateDevices: () => Promise.reject(new Error('NotAllowedError')) };
    const { result } = renderHook(() => useHeadset(list, null));
    await flush();
    expect(result.current).toBe(false);
  });

  it('a permission query that throws does not break the hook', async () => {
    const watch: PermissionWatch = { query: () => { throw new TypeError('unknown permission'); } };
    const { result } = renderHook(() => useHeadset(fakeDevices(HEADSET).list, watch));
    await flush();
    expect(result.current).toBe(true);
  });
});

// Wave 6 review m1: in private mode with no device voice the interviewer only writes, so the hint's
// "it stops to listen" would be untrue there (rule 9: true in every mode).
describe('wave 6 review m1 (ui): the headset hint is true in every mode', () => {
  const show = (privateMode: boolean, deviceVoice: boolean | null) => render(
    <InterviewerOptions settings={DEFAULT_SETTINGS} privateMode={privateMode} deviceVoice={deviceVoice} headset onChange={() => {}} />,
  );

  it('private mode, text only (no device voice): no hint', () => {
    show(true, false);
    expect(screen.queryByText(HEADSET_HINT, { exact: false })).toBeNull();
  });

  it('private mode with a device voice: the hint shows', () => {
    show(true, true);
    expect(screen.getByRole('note').textContent).toContain(HEADSET_HINT);
  });

  it('hybrid or cloud mode, even without a device voice (the online voice speaks): the hint shows', () => {
    show(false, false);
    expect(screen.getByRole('note').textContent).toContain(HEADSET_HINT);
  });
});
