// @vitest-environment happy-dom
// Wave 5 (docs/briefs/iter2/wave5.md, package ui, Setup part):
// - ui-copy review m3: the copy assumes `routing.deviceBrain` is false (pinned below).
// - ui-copy review m4: the instant browser voice can be an online voice even where a device voice exists.
// - ui-copy review m5: plain wording ("run the interviewer itself").
// Rule 9: every sentence true in hybrid and cloud mode, with and without Nano and a device voice.
// Wave 11 removed Private mode, and with it the NM2 tests (decision 7: its built-in rules until the
// pass, then the cloud check's sentence and Gemini Nano's follow-up pick).
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import type { OnDeviceState } from '@/contracts';
import { privacySummary } from './privacy';
import { renderSetup } from './renderSetup';

afterEach(cleanup);

const summary = () => screen.getByRole('region', { name: 'Privacy in this mode' }).textContent ?? '';
const voiceText = () => screen.getByRole('group', { name: "Interviewer's voice" }).textContent ?? '';
const page = () => document.body.textContent ?? '';

// A claim that no AI model is involved in any reply.
const ALWAYS_NO_MODEL = /\. No AI model writes them|built-in rules: no AI model writes them/;
const MAY_BE_ONLINE = /can be an online voice/;

describe('wave 5 (ui): ui-copy review m5, plain words for a non-native reader', () => {
  it('the model row and the checking summary say what the model does, not "run the interviewer itself"', async () => {
    await renderSetup({ onDevice: 'downloadable' });
    expect(page()).not.toContain('run the interviewer itself');
    // Wave 11, decision 4: no Private mode; what the model does now.
    expect(page()).toContain('This laptop can run the on-device model, which can listen to each turn, help with Chinese and coach your English. It is a one-time download.');
    expect(privacySummary({ mode: 'checking', speech: 'ready', voice: 'browser' }).lines.join(' '))
      .toBe('Checking whether this laptop can run the on-device model…');
  });
});

describe('wave 5 (ui): ui-copy review m4, the instant browser voice can be online', () => {
  it('hybrid with a device voice: the hint and the summary say the browser voice can be online', async () => {
    await renderSetup({ deviceVoice: true, settings: { voice: 'browser' } });
    expect(voiceText()).toMatch(MAY_BE_ONLINE);
    expect(summary()).toMatch(MAY_BE_ONLINE);
  });

  it('hybrid, voice still unknown: the same "can be" sentence, no claim either way', async () => {
    await renderSetup({ deviceVoice: null, settings: { voice: 'browser' } });
    expect(voiceText()).toMatch(MAY_BE_ONLINE);
  });

  it('the cloud voice choice needs no such sentence', () => {
    expect(privacySummary({ mode: 'hybrid', speech: 'ready', voice: 'cloud', deviceVoice: true }).lines.join(' ')).not.toMatch(MAY_BE_ONLINE);
  });
});

describe('wave 5 (ui): ui-copy review m3, the copy assumes Gemini Nano does not word replies', () => {
  it('routing.deviceBrain defaults to false: if this fails, the Setup copy must change too', () => {
    // hybridCopy and privacy.ts say the cloud writes the replies and, when it does not answer, the
    // interviewer says nothing. With deviceBrain true, Gemini Nano would word replies after a switch.
    expect(DEFAULT_ROUTING.deviceBrain).toBe(false);
  });
});

describe('wave 5, rule 9 (ui): no unqualified "no AI model" claim in any Setup case', () => {
  const cases: { onDevice: OnDeviceState; cloudModeAccepted: boolean }[] = [
    { onDevice: 'available', cloudModeAccepted: false },
    { onDevice: 'downloadable', cloudModeAccepted: true },
    { onDevice: 'unavailable', cloudModeAccepted: true },
  ];
  for (const c of cases) {
    for (const deviceVoice of [true, false, null] as const) {
      it(`model ${c.onDevice}, device voice ${String(deviceVoice)}: no unqualified "no AI model" claim`, async () => {
        await renderSetup({ onDevice: c.onDevice, deviceVoice, settings: { cloudModeAccepted: c.cloudModeAccepted } });
        expect(summary()).not.toMatch(ALWAYS_NO_MODEL);
        expect(page()).not.toMatch(ALWAYS_NO_MODEL);
      });
    }
  }
});
