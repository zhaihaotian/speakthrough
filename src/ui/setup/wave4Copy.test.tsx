// @vitest-environment happy-dom
// Wave 4 (docs/briefs/iter2/wave4.md, package ui-copy, Setup part):
// 1. Hybrid: a cloud model words each reply (text and code, never audio). Since wave 10 a cloud miss
//    is asked again and with no answer the interviewer says nothing (wave 11, decision 3).
// 2. The voice (lead decision 2), from services.speaker.deviceVoice(): the instant browser voice says
//    when it is an online voice.
// Rule 9: every sentence true in hybrid and cloud mode, with and without a device voice.
// Wave 11 removed Private mode; its tests (rules word the replies, text only, a device voice) went with it.
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { OnDeviceState } from '@/contracts';
import { privacySummary } from './privacy';
import { renderSetup } from './renderSetup';

afterEach(cleanup);

const summary = () => screen.getByRole('region', { name: 'Privacy in this mode' }).textContent ?? '';
const voiceGroup = () => screen.getByRole('group', { name: "Interviewer's voice" });
const voiceText = () => voiceGroup().textContent ?? '';
const voiceRadio = (name: RegExp) => within(voiceGroup()).getByRole<HTMLInputElement>('radio', { name });
const block = () => screen.getByRole('region', { name: 'How the interviewer runs' }).textContent ?? '';
const page = () => document.body.textContent ?? '';

const TEXT_ONLY = /text only/i;
const ONLINE_VOICE = /online voice: the text of each line is sent to a speech service/;
const CLOUD_MISS = 'If the cloud does not answer in time, the interviewer says nothing and a note on the screen tells you.';

describe('wave 4 item 1 (ui-copy): who words the replies', () => {
  it('hybrid: a cloud model words each reply, never from audio, and a miss is said as it is now', async () => {
    await renderSetup();
    const hybrid = block();
    expect(hybrid).toContain("writes the interviewer's replies");
    expect(hybrid).toContain('Your voice is never sent');
    // Wave 11, decision 3: the built-in replies no longer take over (wave 10).
    expect(hybrid).toContain(CLOUD_MISS);
    expect(hybrid).not.toContain('continues on this device');
    expect(summary()).toContain(CLOUD_MISS);
    expect(page()).not.toMatch(/built-in replies take over/);
  });

  it('the model row and the cloud row do not say the interviewer runs on the device model', async () => {
    await renderSetup();
    expect(page()).not.toContain('In Private mode the interviewer runs on it');
    cleanup();
    await renderSetup({ online: false });
    expect(page()).not.toContain('the interviewer continues on this device');
    expect(page()).not.toMatch(/built-in replies|fixed rules/);
    expect(page()).toContain('so the interviewer may not answer until you\'re back online');
  });
});

describe('wave 4 item 2 (ui-copy): the voice, from speaker.deviceVoice()', () => {
  it('hybrid, no device voice: the instant browser voice says it is an online voice', async () => {
    await renderSetup({ deviceVoice: false, settings: { voice: 'browser' } });
    expect(voiceRadio(/Instant browser voice/).disabled).toBe(false);
    expect(voiceText()).toMatch(ONLINE_VOICE);
    expect(summary()).toMatch(ONLINE_VOICE);
    expect(voiceText()).not.toMatch(TEXT_ONLY);
    expect(summary()).not.toMatch(TEXT_ONLY);
  });

  it('hybrid, a device voice: no online-voice sentence', async () => {
    await renderSetup({ deviceVoice: true, settings: { voice: 'browser' } });
    expect(voiceText()).not.toMatch(ONLINE_VOICE);
    expect(summary()).not.toMatch(ONLINE_VOICE);
  });
});

describe('wave 4, rule 9 (ui-copy): true in every mode, with and without Nano and a device voice', () => {
  // Sentences the decisions of wave 4 (and wave 11) made false somewhere.
  const RETIRED = [
    /interviewer runs on this (device|laptop) with Gemini Nano/,
    /browser's own voice/,
    /interviewer continues on this device/,
    /In Private mode the interviewer runs on it/,
    /Private mode/,
    /built-in replies take over/,
  ];
  const cases: { onDevice: OnDeviceState; cloudModeAccepted: boolean }[] = [
    { onDevice: 'available', cloudModeAccepted: false },
    { onDevice: 'unavailable', cloudModeAccepted: true },
  ];
  for (const c of cases) {
    for (const deviceVoice of [true, false, null] as const) {
      it(`model ${c.onDevice}, device voice ${String(deviceVoice)}: no retired sentence`, async () => {
        for (const voice of ['cloud', 'browser'] as const) {
          await renderSetup({ onDevice: c.onDevice, deviceVoice, settings: { cloudModeAccepted: c.cloudModeAccepted, voice } });
          for (const retired of RETIRED) expect(page()).not.toMatch(retired);
          // Text only was a fact of Private mode on a browser without a device voice: never now.
          expect(TEXT_ONLY.test(page())).toBe(false);
          cleanup();
        }
      });
    }
  }

  it('privacySummary: the voice sentence per mode and device voice', () => {
    const lines = (mode: 'hybrid' | 'cloud', voice: 'cloud' | 'browser', deviceVoice: boolean | null) =>
      privacySummary({ mode, speech: 'ready', voice, deviceVoice }).lines.join(' ');
    for (const mode of ['hybrid', 'cloud'] as const) {
      expect(lines(mode, 'browser', false)).toMatch(ONLINE_VOICE);
      expect(lines(mode, 'browser', true)).not.toMatch(ONLINE_VOICE);
      expect(lines(mode, 'browser', null)).not.toMatch(ONLINE_VOICE);
      expect(lines(mode, 'cloud', false)).not.toMatch(TEXT_ONLY);
    }
  });
});
