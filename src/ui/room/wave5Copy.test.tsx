// @vitest-environment happy-dom
// Wave 5 (docs/briefs/iter2/wave5.md, package ui, room and report part):
// - m4: (the MicBar's text-only private toggle, removed in wave 11 with Private mode; the toggle works.)
// - m5: cloud mode covers a model that is only not ready (downloadable, downloading, not
//   responding), so the room and the report say "without a ready on-device model", never
//   "this computer has no on-device model".
// - (NM2, decision 7, private mode only, removed in wave 11 with Private mode.)
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InterviewerView, SessionView } from '@/contracts';
import { PAYLOAD_A, viewFor } from '@/ui/report/fixtures';
import { ReportScreen } from '@/ui/report/ReportScreen';
import { Provide, fakeServices, fakeSession } from '@/ui/report/testing';
import { privacyLine } from './format';
import { fixture } from './fixtures';
import { RoomView } from './RoomView';
import { spyActions } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(cleanup);

const NO_MODEL_CLAIM = /(computer|device) has no on-device model/i;

function withMode(view: SessionView, mode: InterviewerView['mode']): SessionView {
  const base: InterviewerView = view.interviewer ?? { mode: null, thinking: false, engine: 'rules', lastSwitch: null };
  return { ...view, interviewer: { ...base, mode } };
}

function room(view: SessionView) {
  const actions = spyActions();
  render(<RoomView view={view} actions={actions} onLeave={() => {}} permissions={null} />);
  return actions;
}

const voiceButton = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Interviewer voice/ });

describe('wave 5 m4 (ui): the voice toggle', () => {
  const live = fixture('thinkingAloud');

  it('hybrid mode (cloud mode too) and the iteration-1 path: the toggle works and mutes the voice', () => {
    const cases: [InterviewerView['mode'], boolean][] = [['hybrid', false], ['hybrid', true], [null, false]];
    for (const [mode, cloudMode] of cases) {
      const actions = room(withMode({ ...live, voiceMuted: false, cloudMode }, mode));
      expect(voiceButton().disabled).toBe(false);
      expect(voiceButton().getAttribute('aria-label')).toBe('Interviewer voice on');
      voiceButton().click();
      expect(actions.setVoiceMuted).toHaveBeenCalledWith(true);
      cleanup();
    }
  });
});

describe('wave 5 m5 (ui): cloud mode never says the computer has no model', () => {
  it('privacyLine in cloud mode says "without a ready on-device model"', () => {
    for (const speechLocal of [true, false]) {
      const line = privacyLine(true, speechLocal, 'hybrid');
      expect(line).not.toMatch(NO_MODEL_CLAIM);
      expect(line).toContain('Cloud mode: without a ready on-device model, what you say, what you type and your code are sent to Gemini in the cloud');
    }
  });

  it('the app bar tag in cloud mode', () => {
    const view = { ...fixture('cloudMode'), onDevice: 'downloadable' as const };
    room(view);
    const tag = screen.getByText('Cloud mode', { selector: '.modetag' });
    expect(tag.title).not.toMatch(NO_MODEL_CLAIM);
    expect(tag.title).toBe('Without a ready on-device model, what you say and type goes to Gemini in the cloud, as you agreed on the setup screen.');
  });

  it("the report's consent dialog in cloud mode", () => {
    const session = fakeSession({ ...viewFor({ state: 'confirm', payload: PAYLOAD_A }), cloudMode: true });
    render(
      <Provide services={fakeServices({ online: true }).services}>
        <ReportScreen session={session.store} onAgain={() => undefined} onHistory={() => undefined} />
      </Provide>,
    );
    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text).not.toMatch(NO_MODEL_CLAIM);
    expect(text).toContain('Without a ready on-device model, what you said during the interview was already processed by Gemini in the cloud.');
  });
});
