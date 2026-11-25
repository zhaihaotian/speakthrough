// @vitest-environment happy-dom
// Fix wave, lead decision 1 (PRIV-B1, PRIV-M1, PRIV-M2): in Hybrid and cloud mode the cloud voice may
// read every line, also one that quotes the candidate's code. Setup must say exactly that. (Wave 11
// removed Private mode, and with it the tests of its "no line to the cloud voice" copy.)
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { privacySummary } from './privacy';
import { renderSetup } from './renderSetup';

afterEach(cleanup);

const HYBRID_VOICE = "The natural voice is made in the cloud from the interviewer's lines, which can quote your code.";

const summary = () => screen.getByRole('region', { name: 'Privacy in this mode' }).textContent ?? '';
const voiceGroup = () => screen.getByRole('group', { name: "Interviewer's voice" });
const voiceRadio = (name: RegExp) => within(voiceGroup()).getByRole<HTMLInputElement>('radio', { name });

describe('decision 1 (setup-ui part): the interviewer voice copy', () => {
  it('hybrid: the natural voice is offered and the copy says the lines can quote your code', async () => {
    await renderSetup({ settings: { voice: 'cloud' } });
    expect(voiceRadio(/Natural cloud voice/).disabled).toBe(false);
    expect(voiceRadio(/Natural cloud voice/).checked).toBe(true);
    expect(voiceRadio(/Instant browser voice/).disabled).toBe(false);
    expect(voiceGroup().textContent ?? '').toContain('which can quote your code');
    expect(voiceGroup().textContent ?? '').not.toMatch(/Private mode|Text only/);
    expect(summary()).toContain(HYBRID_VOICE);
  });

  it('cloud mode: the same natural-voice sentence', async () => {
    await renderSetup({ onDevice: 'unsupported', settings: { cloudModeAccepted: true, voice: 'cloud' } });
    expect(summary()).toContain('Cloud mode');
    expect(summary()).toContain(HYBRID_VOICE);
    expect(voiceRadio(/Natural cloud voice/).disabled).toBe(false);
  });

  it('privacySummary: one rule per mode, whatever voice is stored', () => {
    for (const mode of ['hybrid', 'cloud'] as const) {
      expect(privacySummary({ mode, speech: 'ready', voice: 'cloud' }).lines.join(' ')).toContain(HYBRID_VOICE);
      expect(privacySummary({ mode, speech: 'ready', voice: 'browser' }).lines.join(' ')).not.toContain('natural voice');
    }
  });
});
