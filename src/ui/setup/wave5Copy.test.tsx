// @vitest-environment happy-dom
// Wave 5 (docs/briefs/iter2/wave5.md, package ui, Setup part):
// - NM2, lead decision 7: in Private mode the replies come from built-in rules during the interview;
//   after the code passes every hidden test the cloud checks it once, and one sentence of that check
//   can start the follow-up question, which Gemini Nano helps pick from the problem's own list.
//   "No AI model writes them" as a plain claim about every reply is retired.
// - ui-copy review m3: the copy assumes `routing.deviceBrain` is false (pinned below).
// - ui-copy review m4: the instant browser voice can be an online voice even where a device voice exists.
// - ui-copy review m5: plain wording ("for them", "where it can", "run the interviewer itself").
// Rule 9: every sentence true in private, hybrid and cloud mode, with and without Nano and a device voice.
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import type { OnDeviceState } from '@/contracts';
import { privacySummary } from './privacy';
import { renderSetup } from './renderSetup';

afterEach(cleanup);

const summary = () => screen.getByRole('region', { name: 'Privacy in this mode' }).textContent ?? '';
const voiceText = () => screen.getByRole('group', { name: "Interviewer's voice" }).textContent ?? '';
const card = (name: 'Hybrid' | 'Private') =>
  within(screen.getByRole('group', { name: 'How the interviewer runs' }))
    .getByRole<HTMLInputElement>('radio', { name }).closest('label')?.textContent ?? '';
const page = () => document.body.textContent ?? '';

// Wave 6 (wave-5 ui-review m1): "can help pick"; m2: the card says it in two sentences, the summary in one.
const FOLLOW_UP = 'One sentence from that check can start the follow-up question, and Gemini Nano on this device can help pick that question from the problem\'s own list.';
const CARD_FOLLOW_UP = 'One sentence from that check can start the follow-up question.';
const CARD_PICK = "It can also help pick the follow-up question from the problem's own list.";
// A claim that no AI model is involved in any reply, which the cloud check's sentence makes false.
// (The wave-4 forms: "… test results. No AI model writes them, …" and "built-in rules: no AI model writes them".)
const ALWAYS_NO_MODEL = /\. No AI model writes them|built-in rules: no AI model writes them/;
const MAY_BE_ONLINE = /can be an online voice/;

describe('wave 5 NM2 (ui): Private-mode copy about who words the replies (decision 7)', () => {
  it('the Private card: built-in rules until the code passes, then the cloud check and the follow-up pick', async () => {
    await renderSetup({ settings: { interviewMode: 'private' } });
    const priv = card('Private');
    expect(priv).toContain("Until your code passes every hidden test, the interviewer's replies come from built-in rules that read your code and the test results, and no AI model writes them.");
    expect(priv).toContain('After that, your code is sent once to the cloud for a complexity check.');
    expect(priv).toContain(CARD_FOLLOW_UP);
    expect(priv).toContain(CARD_PICK);
    expect(priv).not.toMatch(ALWAYS_NO_MODEL);
  });

  it('the privacy summary says the same, and no sentence claims that no model ever writes a reply', async () => {
    await renderSetup({ settings: { interviewMode: 'private' } });
    const text = summary();
    expect(text).toContain("Until your code passes every hidden test, the interviewer's replies come from built-in rules, and no AI model writes them.");
    expect(text).toContain(FOLLOW_UP);
    expect(text).not.toMatch(ALWAYS_NO_MODEL);
    expect(text).not.toContain('nothing you say or type is sent for them');
  });

  it('hybrid and cloud mode do not get the private follow-up sentence', () => {
    for (const mode of ['hybrid', 'cloud'] as const) {
      expect(privacySummary({ mode, speech: 'ready', voice: 'browser' }).lines.join(' ')).not.toMatch(/can (also )?help pick/);
    }
  });
});

describe('wave 5 (ui): ui-copy review m5, plain words for a non-native reader', () => {
  it('the Private card drops "for them" and "where it can"', async () => {
    await renderSetup({ settings: { interviewMode: 'private' } });
    const priv = card('Private');
    expect(priv).not.toContain('leaves this device for them');
    expect(priv).not.toContain('where it can');
    expect(priv).toContain('Gemini Nano on this device listens to each turn when this laptop supports it, helps with Chinese and coaches your English.');
  });

  it('the model row and the checking summary say "Private mode", not "run the interviewer itself"', async () => {
    await renderSetup({ onDevice: 'downloadable', settings: { interviewMode: 'hybrid' } });
    expect(page()).not.toContain('run the interviewer itself');
    expect(page()).toContain('This laptop can run Private mode. The model is a one-time download.');
    expect(privacySummary({ mode: 'checking', speech: 'ready', voice: 'browser' }).lines.join(' '))
      .toBe('Checking whether this laptop can run Private mode…');
  });
});

describe('wave 5 (ui): ui-copy review m4, the instant browser voice can be online', () => {
  it('hybrid with a device voice: the hint and the summary say the browser voice can be online', async () => {
    await renderSetup({ deviceVoice: true, settings: { interviewMode: 'hybrid', voice: 'browser' } });
    expect(voiceText()).toMatch(MAY_BE_ONLINE);
    expect(summary()).toMatch(MAY_BE_ONLINE);
  });

  it('hybrid, voice still unknown: the same "can be" sentence, no claim either way', async () => {
    await renderSetup({ deviceVoice: null, settings: { interviewMode: 'hybrid', voice: 'browser' } });
    expect(voiceText()).toMatch(MAY_BE_ONLINE);
  });

  it('private mode never says the voice can be online, and the cloud voice choice needs no such sentence', () => {
    for (const deviceVoice of [true, false, null] as const) {
      expect(privacySummary({ mode: 'private', speech: 'ready', voice: 'browser', deviceVoice }).lines.join(' ')).not.toMatch(MAY_BE_ONLINE);
    }
    expect(privacySummary({ mode: 'hybrid', speech: 'ready', voice: 'cloud', deviceVoice: true }).lines.join(' ')).not.toMatch(MAY_BE_ONLINE);
  });
});

describe('wave 5 (ui): ui-copy review m3, the copy assumes Gemini Nano does not word replies', () => {
  it('routing.deviceBrain defaults to false: if this fails, the Private and Hybrid copy must change too', () => {
    // ModeChooser.privateCopy / hybridCopy and privacy.ts say the built-in rules answer when the
    // cloud is not used. With deviceBrain true, Gemini Nano would word replies instead.
    expect(DEFAULT_ROUTING.deviceBrain).toBe(false);
  });
});

describe('wave 5, rule 9 (ui): the decision-7 copy holds in every Setup case', () => {
  const cases: { mode: 'private' | 'hybrid'; onDevice: OnDeviceState; cloudModeAccepted: boolean }[] = [
    { mode: 'private', onDevice: 'available', cloudModeAccepted: false },
    { mode: 'hybrid', onDevice: 'available', cloudModeAccepted: false },
    { mode: 'hybrid', onDevice: 'downloadable', cloudModeAccepted: true },
    { mode: 'hybrid', onDevice: 'unavailable', cloudModeAccepted: true },
  ];
  for (const c of cases) {
    for (const deviceVoice of [true, false, null] as const) {
      it(`${c.mode} (model ${c.onDevice}), device voice ${String(deviceVoice)}: no unqualified "no AI model" claim`, async () => {
        await renderSetup({ onDevice: c.onDevice, deviceVoice, settings: { interviewMode: c.mode, cloudModeAccepted: c.cloudModeAccepted } });
        expect(summary()).not.toMatch(ALWAYS_NO_MODEL);
        for (const label of document.querySelectorAll('.mode-card')) expect(label.textContent ?? '').not.toMatch(ALWAYS_NO_MODEL);
      });
    }
  }
});
