// @vitest-environment happy-dom
// Wave 6 (docs/briefs/iter2/wave6.md, package ui item 2), wave-5 ui-review m3: the text-only voice
// switch must follow the session's own rule (session/voice.ts: deviceOnly = private && !cloudMode).
// A private session in cloud mode speaks with the cloud or browser voice, so the switch must work.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InterviewerView, SessionView } from '@/contracts';
import { fixture } from './fixtures';
import { RoomView } from './RoomView';
import { spyActions } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(cleanup);

function privateView(cloudMode: boolean): SessionView {
  const live = fixture('thinkingAloud');
  const base: InterviewerView = live.interviewer ?? { mode: null, thinking: false, engine: 'rules', lastSwitch: null };
  return { ...live, voiceMuted: false, cloudMode, interviewer: { ...base, mode: 'private' } };
}

const voiceButton = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Interviewer voice/ });

describe('wave 6 (ui): wave-5 ui-review m3, MicBar and cloudMode', () => {
  it('private mode in cloud mode, no device voice: the switch still mutes the voice that plays', () => {
    const actions = spyActions();
    render(<RoomView view={privateView(true)} actions={actions} onLeave={() => {}} permissions={null} deviceVoice={false} />);
    const button = voiceButton();
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-label')).toBe('Interviewer voice on');
    expect(button.title).not.toMatch(/Private mode uses no online voice/);
    button.click();
    expect(actions.setVoiceMuted).toHaveBeenCalledWith(true);
  });

  it('private mode without cloud mode, no device voice: still text only (wave 5 m4 holds)', () => {
    render(<RoomView view={privateView(false)} actions={spyActions()} onLeave={() => {}} permissions={null} deviceVoice={false} />);
    expect(voiceButton().disabled).toBe(true);
    expect(voiceButton().getAttribute('aria-label')).toBe('Interviewer voice off: text only');
  });
});
