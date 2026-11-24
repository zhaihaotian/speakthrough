// @vitest-environment happy-dom
// Wave 5 (docs/briefs/iter2/wave5.md, package ui, room and report part):
// - m4: the MicBar does not show the interviewer's voice as on in text-only private mode.
// - m5: cloud mode covers a model that is only not ready (downloadable, downloading, not
//   responding), so the room and the report say "without a ready on-device model", never
//   "this computer has no on-device model".
// - NM2, lead decision 7, where the room repeats it: in private mode one sentence of the cloud's
//   code check can start the follow-up question.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InterviewerView, SessionView } from '@/contracts';
import { PAYLOAD_A, viewFor } from '@/ui/report/fixtures';
import { ReportScreen } from '@/ui/report/ReportScreen';
import { Provide, fakeServices, fakeSession } from '@/ui/report/testing';
import { privacyLine } from './format';
import { fixture } from './fixtures';
import { RoomView } from './RoomView';
import { spyActions, visibleText } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(cleanup);

const NO_MODEL_CLAIM = /(computer|device) has no on-device model/i;

function withMode(view: SessionView, mode: InterviewerView['mode']): SessionView {
  const base: InterviewerView = view.interviewer ?? { mode: null, thinking: false, engine: 'rules', lastSwitch: null };
  return { ...view, interviewer: { ...base, mode } };
}

function room(view: SessionView, deviceVoice: boolean | null) {
  const actions = spyActions();
  render(<RoomView view={view} actions={actions} onLeave={() => {}} permissions={null} deviceVoice={deviceVoice} />);
  return actions;
}

const voiceButton = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Interviewer voice/ });

describe('wave 5 m4 (ui): the voice toggle in text-only private mode', () => {
  const live = fixture('thinkingAloud');

  it('private mode, no device voice: the toggle is off, disabled and says text only', () => {
    const actions = room(withMode({ ...live, voiceMuted: false }, 'private'), false);
    const button = voiceButton();
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Interviewer voice off: text only');
    expect(button.textContent).not.toContain('On');
    expect(button.textContent).toContain('Off');
    expect(button.title).toBe('Text only: this browser has no voice on this device, and Private mode uses no online voice.');
    button.click();
    expect(actions.setVoiceMuted).not.toHaveBeenCalled();
  });

  it('hybrid mode without a device voice, or private mode with one or unknown: the toggle works as before', () => {
    const cases: [InterviewerView['mode'], boolean | null][] = [['hybrid', false], ['private', true], ['private', null], [null, false]];
    for (const [mode, deviceVoice] of cases) {
      room(withMode({ ...live, voiceMuted: false }, mode), deviceVoice);
      expect(voiceButton().disabled).toBe(false);
      expect(voiceButton().getAttribute('aria-label')).toBe('Interviewer voice on');
      cleanup();
    }
  });
});

describe('wave 5 m5 (ui): cloud mode never says the computer has no model', () => {
  it('privacyLine in cloud mode says "without a ready on-device model"', () => {
    for (const speechLocal of [true, false]) {
      const line = privacyLine(true, speechLocal, 'hybrid', null);
      expect(line).not.toMatch(NO_MODEL_CLAIM);
      expect(line).toContain('Cloud mode: without a ready on-device model, what you say, what you type and your code are sent to Gemini in the cloud');
    }
  });

  it('the app bar tag in cloud mode', () => {
    const view = { ...fixture('cloudMode'), onDevice: 'downloadable' as const };
    room(view, null);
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

describe('wave 5 NM2 (ui, room): the private start note names the follow-up sentence', () => {
  it('private mode: one sentence of the code check can start the follow-up question', () => {
    for (const dv of [true, false, null] as const) {
      expect(privacyLine(false, true, 'private', dv)).toContain('One sentence from that check can start the follow-up question.');
    }
  });

  it('the overlay shows it in private mode', () => {
    room(withMode(fixture('start'), 'private'), true);
    expect(visibleText(document.body)).toContain('One sentence from that check can start the follow-up question.');
  });
});
