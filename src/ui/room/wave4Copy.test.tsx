// @vitest-environment happy-dom
// Wave 4 (docs/briefs/iter2/wave4.md, package ui-copy, room part):
// 2. Private mode on a browser without a device voice is text only, and the room says so once
//    (lead decision 2, from services.speaker.deviceVoice()).
// 3. While the view's engine is 'rules' (layer 1 words the replies), nothing in the room says the
//    interviewer runs "on this device".
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServicesProvider } from '@/app/context';
import type { InterviewerView, SessionView } from '@/contracts';
import { fakeServices } from '@/ui/setup/fakeServices';
import { createDemoStore } from './demoStore';
import { engineSwitchText, offlineLine, privacyLine } from './format';
import { fixture } from './fixtures';
import { RoomScreen } from './index';
import { renderRoom, visibleText } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(cleanup);

const TEXT_ONLY = /text only/i;
const REPLIES_ON_DEVICE = /interview(er)? (runs|continues) on this device/i;

function withInterviewer(view: SessionView, patch: Partial<InterviewerView>): SessionView {
  const base: InterviewerView = view.interviewer ?? { mode: null, thinking: false, engine: 'rules', lastSwitch: null };
  return { ...view, interviewer: { ...base, ...patch } };
}

const startView = (mode: InterviewerView['mode']) =>
  withInterviewer(fixture('start'), { mode, engine: mode === 'private' ? 'rules' : 'cloud', lastSwitch: null });

function count(text: string, re: RegExp): number {
  return text.split(re).length - 1;
}

describe('wave 4 item 2 (ui-copy, room): text only in private mode without a device voice', () => {
  it('privacyLine: the private voice sentence follows the device voice', () => {
    expect(privacyLine(false, true, 'private', false)).toContain(
      'This browser has no voice on this device, so the interviewer is text only: its lines are shown, not read aloud.',
    );
    expect(privacyLine(false, true, 'private', true)).toContain('The interviewer speaks with a voice on this device, never an online voice.');
    expect(privacyLine(false, true, 'private', null)).toContain('if this browser has none, its lines are shown as text');
    for (const dv of [true, false, null] as const) {
      expect(privacyLine(false, true, 'private', dv)).not.toContain("browser's own voice");
      // Hybrid and cloud mode are never text only.
      expect(privacyLine(false, true, 'hybrid', dv)).not.toMatch(TEXT_ONLY);
      expect(privacyLine(true, true, 'hybrid', dv)).not.toMatch(TEXT_ONLY);
    }
  });

  it('the start overlay says it once, from the speaker, in private mode only', async () => {
    const { services } = fakeServices({ deviceVoice: false });
    const store = createDemoStore(startView('private'));
    const { container, unmount } = render(
      <ServicesProvider services={services}><RoomScreen session={store} onLeave={() => {}} /></ServicesProvider>,
    );
    await act(async () => { await Promise.resolve(); });
    expect(count(visibleText(container), TEXT_ONLY)).toBe(1);
    unmount();

    const hybrid = render(
      <ServicesProvider services={services}>
        <RoomScreen session={createDemoStore(startView('hybrid'))} onLeave={() => {}} />
      </ServicesProvider>,
    );
    await act(async () => { await Promise.resolve(); });
    expect(visibleText(hybrid.container)).not.toMatch(TEXT_ONLY);
  });

  it('with a device voice the overlay says the voice runs on this device', async () => {
    const { services } = fakeServices({ deviceVoice: true });
    const { container } = render(
      <ServicesProvider services={services}>
        <RoomScreen session={createDemoStore(startView('private'))} onLeave={() => {}} />
      </ServicesProvider>,
    );
    await act(async () => { await Promise.resolve(); });
    expect(visibleText(container)).toContain('a voice on this device, never an online voice');
    expect(visibleText(container)).not.toMatch(TEXT_ONLY);
  });
});

describe('wave 4 item 3 (ui-copy, room): no "on this device" for replies while the engine is rules', () => {
  it('engineSwitchText: a switch to the device reads as built-in replies once the engine is rules', () => {
    const toDevice = { at: 1, from: 'cloud', to: 'device', reason: 'misses' } as const;
    expect(engineSwitchText(toDevice, 'rules')).toBe('The cloud model is slow right now, so the interviewer uses its built-in replies.');
    expect(engineSwitchText({ ...toDevice, reason: 'offline' }, 'rules')).toBe("You're offline, so the interviewer uses its built-in replies.");
    // Unchanged while the device really words the replies.
    expect(engineSwitchText(toDevice, 'device')).toBe('The cloud model is slow right now, so the interviewer runs on this device.');
  });

  it('offlineLine: built-in replies while the engine is rules', () => {
    expect(offlineLine(false, 'rules')).not.toMatch(REPLIES_ON_DEVICE);
    expect(offlineLine(false, 'rules')).toContain('built-in replies');
    expect(offlineLine(false, 'device')).toMatch(REPLIES_ON_DEVICE);
  });

  it('the room: banner, offline strip and overlay never say "on this device" for replies on rules', () => {
    const live = fixture('v03Growing');
    const view = withInterviewer({ ...live, offline: true }, {
      mode: 'hybrid', engine: 'rules', lastSwitch: { at: 5, from: 'cloud', to: 'device', reason: 'misses' },
    });
    const { container } = renderRoom(view);
    const text = visibleText(container);
    expect(text).toContain('so the interviewer uses its built-in replies');
    expect(text).not.toMatch(REPLIES_ON_DEVICE);
  });
});
