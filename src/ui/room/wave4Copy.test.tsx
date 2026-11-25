// @vitest-environment happy-dom
// Wave 4 (docs/briefs/iter2/wave4.md, package ui-copy, room part):
// 2. (Private mode's text-only interviewer, removed in wave 11: the room never says text only.)
// 3. While the view's engine is 'rules', nothing in the room says the interviewer runs "on this
//    device". Since wave 10 no built-in reply takes over either (wave 11, decision 3).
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
  withInterviewer(fixture('start'), { mode, engine: 'cloud', lastSwitch: null });

describe('wave 4 item 2 (ui-copy, room): never text only since wave 11', () => {
  it('privacyLine: hybrid and cloud mode are never text only', () => {
    expect(privacyLine(false, true, 'hybrid')).not.toMatch(TEXT_ONLY);
    expect(privacyLine(true, true, 'hybrid')).not.toMatch(TEXT_ONLY);
  });

  it('the start overlay says nothing about text only, whatever voice the browser has', async () => {
    for (const deviceVoice of [true, false] as const) {
      const { services } = fakeServices({ deviceVoice });
      const { container, unmount } = render(
        <ServicesProvider services={services}><RoomScreen session={createDemoStore(startView('hybrid'))} onLeave={() => {}} /></ServicesProvider>,
      );
      await act(async () => { await Promise.resolve(); });
      expect(visibleText(container)).not.toMatch(TEXT_ONLY);
      expect(visibleText(container)).not.toMatch(/Private mode|a voice on this device/);
      unmount();
    }
  });
});

describe('wave 4 item 3 (ui-copy, room): no "on this device" for replies while the engine is rules', () => {
  it('engineSwitchText: once the engine is rules, says what a miss does now (wave 10), not built-in replies', () => {
    const toDevice = { at: 1, from: 'cloud', to: 'device', reason: 'misses' } as const;
    expect(engineSwitchText(toDevice, 'rules'))
      .toBe('The cloud model is slow right now. If no model answers in time, the interviewer says nothing and a note on the screen tells you.');
    expect(engineSwitchText({ ...toDevice, reason: 'offline' }, 'rules')).toBe("You're offline, so the interviewer may not answer until you're back online.");
    // Unchanged while the device really words the replies.
    expect(engineSwitchText(toDevice, 'device')).toBe('The cloud model is slow right now, so the interviewer runs on this device.');
  });

  it('offlineLine: the iteration-1 path keeps its built-in replies while the engine is rules', () => {
    expect(offlineLine(false, 'rules')).not.toMatch(REPLIES_ON_DEVICE);
    expect(offlineLine(false, 'rules')).toContain('built-in replies');
    expect(offlineLine(false, 'device')).toMatch(REPLIES_ON_DEVICE);
  });

  it('offlineLine, hybrid (cloud mode too): no built-in replies, and "on this device" only when the device words them', () => {
    const MAY_NOT = "You're offline, so the interviewer may not answer until you're back online; your report will be generated then.";
    for (const cloudMode of [false, true]) {
      expect(offlineLine(cloudMode, 'rules', 'hybrid')).toBe(MAY_NOT);
      expect(offlineLine(cloudMode, 'cloud', 'hybrid')).toBe(MAY_NOT);
    }
    expect(offlineLine(false, 'device', 'hybrid')).toMatch(REPLIES_ON_DEVICE);
  });

  it('the room: banner, offline strip and overlay never say "on this device" for replies on rules', () => {
    const live = fixture('v03Growing');
    const view = withInterviewer({ ...live, offline: true }, {
      mode: 'hybrid', engine: 'rules', lastSwitch: { at: 5, from: 'cloud', to: 'device', reason: 'misses' },
    });
    const { container } = renderRoom(view);
    const text = visibleText(container);
    expect(text).toContain('If no model answers in time, the interviewer says nothing and a note on the screen tells you.');
    expect(text).toContain("You're offline, so the interviewer may not answer until you're back online");
    expect(text).not.toMatch(REPLIES_ON_DEVICE);
    expect(text).not.toMatch(/built-in replies|fixed rules/);
  });
});
