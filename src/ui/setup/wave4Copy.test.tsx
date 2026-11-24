// @vitest-environment happy-dom
// Wave 4 (docs/briefs/iter2/wave4.md, package ui-copy, Setup part):
// 1. Private mode: the replies come from built-in rules, no AI model words them; Gemini Nano hears,
//    helps with Chinese and coaches. Hybrid: a cloud model words each reply (text and code, never
//    audio); the built-in replies take over when the cloud is slow.
// 2. The voice (lead decision 2), from services.speaker.deviceVoice(): private mode on a browser
//    without a device voice is text only, with the reason; the instant browser voice says when it is
//    an online voice.
// Rule 9: every sentence true in private, hybrid and cloud mode, with and without a device voice.
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { OnDeviceState } from '@/contracts';
import { privacySummary } from './privacy';
import { renderSetup } from './renderSetup';

afterEach(cleanup);

const summary = () => screen.getByRole('region', { name: 'Privacy in this mode' }).textContent ?? '';
const voiceGroup = () => screen.getByRole('group', { name: "Interviewer's voice" });
const voiceText = () => voiceGroup().textContent ?? '';
const voiceRadio = (name: RegExp) => within(voiceGroup()).getByRole<HTMLInputElement>('radio', { name });
const modeRadio = (name: 'Hybrid' | 'Private') =>
  within(screen.getByRole('group', { name: 'How the interviewer runs' })).getByRole<HTMLInputElement>('radio', { name });
const card = (name: 'Hybrid' | 'Private') => modeRadio(name).closest('label')?.textContent ?? '';
const page = () => document.body.textContent ?? '';

const TEXT_ONLY = /text only/i;
const ONLINE_VOICE = /online voice: the text of each line is sent to a speech service/;

describe('wave 4 item 1 (ui-copy): who words the replies', () => {
  it('private: the card says the replies come from built-in rules and no AI model words them', async () => {
    await renderSetup({ settings: { interviewMode: 'private' } });
    const priv = card('Private');
    expect(priv).toContain('replies come from built-in rules that read your code and the test results');
    // Wave 5 decision 7 and ui-copy review m5: "no AI model" holds until the pass; plainer words.
    expect(priv).toContain('and no AI model writes them');
    expect(priv).not.toContain('nothing you say or type leaves this device for them');
    expect(priv).toContain('Gemini Nano on this device listens to each turn when this laptop supports it, helps with Chinese and coaches your English');
    expect(priv).not.toMatch(/interviewer runs on this device with Gemini Nano/);
  });

  it('private: the privacy summary says the same, not that Gemini Nano runs the interviewer', async () => {
    await renderSetup({ settings: { interviewMode: 'private' } });
    // Wave 5 decision 7: only until the code passes.
    expect(summary()).toContain('the interviewer\'s replies come from built-in rules, and no AI model writes them');
    expect(summary()).not.toContain('runs on this laptop with Gemini Nano');
  });

  it('hybrid: a cloud model words each reply, never from audio, and the built-in replies take over', async () => {
    await renderSetup({ settings: { interviewMode: 'hybrid' } });
    const hybrid = card('Hybrid');
    expect(hybrid).toContain("writes the interviewer's replies");
    expect(hybrid).toContain('Your voice is never sent');
    expect(hybrid).toContain('If the cloud is slow or offline, the built-in replies take over.');
    expect(hybrid).not.toContain('continues on this device');
    expect(summary()).toContain('When the cloud is slow, the built-in replies take over.');
  });

  it('the model row and the cloud row do not say the interviewer runs on the device model', async () => {
    await renderSetup({ settings: { interviewMode: 'private' } });
    expect(page()).not.toContain('In Private mode the interviewer runs on it');
    cleanup();
    await renderSetup({ online: false, settings: { interviewMode: 'hybrid' } });
    expect(page()).not.toContain('the interviewer continues on this device');
    expect(page()).toContain('In Hybrid mode the interviewer goes on with its built-in replies');
  });
});

describe('wave 4 item 2 (ui-copy): the voice, from speaker.deviceVoice()', () => {
  it('private, no device voice: text only, with the reason, in the voice choice, the card and the summary', async () => {
    await renderSetup({ deviceVoice: false, settings: { interviewMode: 'private', voice: 'browser' } });
    expect(voiceRadio(/Instant browser voice/).disabled).toBe(true);
    expect(voiceRadio(/Instant browser voice/).checked).toBe(false);
    expect(voiceRadio(/Natural cloud voice/).disabled).toBe(true);
    expect(voiceText()).toMatch(TEXT_ONLY);
    expect(voiceText()).toContain('this browser has no voice on this device');
    expect(card('Private')).toMatch(TEXT_ONLY);
    expect(summary()).toContain('This browser has no voice on this device, so the interviewer is text only in Private mode');
    // Nothing claims a voice speaks in this case.
    expect(page()).not.toMatch(/speaks with (the|a|your) (browser's own )?voice/);
  });

  it('private, a device voice: it speaks with a voice on this device, never an online one', async () => {
    await renderSetup({ deviceVoice: true, settings: { interviewMode: 'private', voice: 'cloud' } });
    expect(voiceRadio(/Instant browser voice/).checked).toBe(true);
    expect(voiceRadio(/Instant browser voice/).disabled).toBe(false);
    expect(voiceText()).toContain('A voice on this device.');
    expect(voiceText()).not.toMatch(TEXT_ONLY);
    // Wave 6 (wave-5 ui-review m2): "The interviewer", not "It" after the Gemini Nano sentence.
    expect(card('Private')).toContain('The interviewer speaks with a voice on this device.');
    expect(summary()).toContain('The interviewer speaks with a voice on this device: no interviewer line is sent to an online voice.');
  });

  it('private, still checking: no claim either way', async () => {
    await renderSetup({ deviceVoice: null, settings: { interviewMode: 'private' } });
    expect(voiceText()).toContain('Checking whether this browser has one');
    expect(card('Private')).toContain('The interviewer speaks only with a voice on this device, or shows its lines as text if there is none.');
    expect(summary()).toContain('if this browser has none, its lines are shown as text');
  });

  it('hybrid, no device voice: the instant browser voice says it is an online voice', async () => {
    await renderSetup({ deviceVoice: false, settings: { interviewMode: 'hybrid', voice: 'browser' } });
    expect(voiceRadio(/Instant browser voice/).disabled).toBe(false);
    expect(voiceText()).toMatch(ONLINE_VOICE);
    expect(summary()).toMatch(ONLINE_VOICE);
    // Only the Private card (what Private would do here) may say text only.
    expect(voiceText()).not.toMatch(TEXT_ONLY);
    expect(summary()).not.toMatch(TEXT_ONLY);
  });

  it('hybrid, a device voice: no online-voice sentence', async () => {
    await renderSetup({ deviceVoice: true, settings: { interviewMode: 'hybrid', voice: 'browser' } });
    expect(voiceText()).not.toMatch(ONLINE_VOICE);
    expect(summary()).not.toMatch(ONLINE_VOICE);
  });

  it('switching from Private to Hybrid on a browser without a device voice gives the voice choice back', async () => {
    await renderSetup({ deviceVoice: false, settings: { interviewMode: 'private', voice: 'cloud' } });
    fireEvent.click(modeRadio('Hybrid'));
    expect(voiceRadio(/Natural cloud voice/).checked).toBe(true);
    expect(voiceRadio(/Instant browser voice/).disabled).toBe(false);
    expect(voiceText()).not.toMatch(TEXT_ONLY);
    expect(summary()).not.toMatch(TEXT_ONLY);
  });
});

describe('wave 4, rule 9 (ui-copy): true in every mode, with and without Nano and a device voice', () => {
  // Sentences the decisions of wave 4 made false somewhere.
  const RETIRED = [
    /interviewer runs on this (device|laptop) with Gemini Nano/,
    /browser's own voice/,
    /interviewer continues on this device/,
    /In Private mode the interviewer runs on it/,
  ];
  const cases: { mode: 'private' | 'hybrid'; onDevice: OnDeviceState; cloudModeAccepted: boolean }[] = [
    { mode: 'private', onDevice: 'available', cloudModeAccepted: false },
    { mode: 'hybrid', onDevice: 'available', cloudModeAccepted: false },
    { mode: 'hybrid', onDevice: 'unavailable', cloudModeAccepted: true },
  ];
  for (const c of cases) {
    for (const deviceVoice of [true, false, null] as const) {
      it(`${c.mode} (model ${c.onDevice}), device voice ${String(deviceVoice)}: no retired sentence`, async () => {
        for (const voice of ['cloud', 'browser'] as const) {
          await renderSetup({
            onDevice: c.onDevice, deviceVoice,
            settings: { interviewMode: c.mode, cloudModeAccepted: c.cloudModeAccepted, voice },
          });
          for (const retired of RETIRED) expect(page()).not.toMatch(retired);
          // Text only is a private-mode fact of a browser without a device voice, nothing else.
          const textOnly = c.mode === 'private' && c.onDevice === 'available' && deviceVoice === false;
          expect(TEXT_ONLY.test(summary())).toBe(textOnly);
          cleanup();
        }
      });
    }
  }

  it('privacySummary: the voice sentence per mode and device voice', () => {
    const lines = (mode: 'private' | 'hybrid' | 'cloud', voice: 'cloud' | 'browser', deviceVoice: boolean | null) =>
      privacySummary({ mode, speech: 'ready', voice, deviceVoice }).lines.join(' ');
    expect(lines('private', 'cloud', false)).toMatch(TEXT_ONLY);
    expect(lines('private', 'cloud', true)).toContain('a voice on this device');
    expect(lines('private', 'browser', null)).toContain('if this browser has none');
    for (const mode of ['hybrid', 'cloud'] as const) {
      expect(lines(mode, 'browser', false)).toMatch(ONLINE_VOICE);
      expect(lines(mode, 'browser', true)).not.toMatch(ONLINE_VOICE);
      expect(lines(mode, 'browser', null)).not.toMatch(ONLINE_VOICE);
      expect(lines(mode, 'cloud', false)).not.toMatch(TEXT_ONLY);
    }
  });
});
