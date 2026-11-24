// @vitest-environment happy-dom
// Fix wave, lead decision 1 (PRIV-B1, PRIV-M1, PRIV-M2): in Private mode no interviewer line goes to
// the cloud voice; in Hybrid and cloud mode the cloud voice may read every line, also one that quotes
// the candidate's code. Setup must say exactly that, in each mode.
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { privacySummary } from './privacy';
import { renderSetup } from './renderSetup';

afterEach(cleanup);

const HYBRID_VOICE = "The natural voice is made in the cloud from the interviewer's lines, which can quote your code.";

const summary = () => screen.getByRole('region', { name: 'Privacy in this mode' }).textContent ?? '';
const voiceGroup = () => screen.getByRole('group', { name: "Interviewer's voice" });
const voiceRadio = (name: RegExp) => within(voiceGroup()).getByRole<HTMLInputElement>('radio', { name });
const modeRadio = (name: 'Hybrid' | 'Private') =>
  within(screen.getByRole('group', { name: 'How the interviewer runs' })).getByRole<HTMLInputElement>('radio', { name });

describe('decision 1 (setup-ui part): the interviewer voice copy', () => {
  it('private: the natural voice shows as not used, with the reason, and the browser voice as the one used', async () => {
    const { controls, services } = await renderSetup({ settings: { interviewMode: 'private', voice: 'cloud' } });
    expect(voiceRadio(/Natural cloud voice/).disabled).toBe(true);
    expect(voiceRadio(/Natural cloud voice/).checked).toBe(false);
    expect(voiceRadio(/Instant browser voice/).checked).toBe(true);
    const group = voiceGroup().textContent ?? '';
    expect(group).toContain('Not used in Private mode');
    // Wave 4 decision 2: in Private mode no line goes to any online voice, the cloud one included.
    expect(group).toContain('no interviewer line is sent to an online voice');
    // The stored choice is kept for when the user goes back to Hybrid.
    expect(services.settings().voice).toBe('cloud');
    expect(controls.calls.updateSettings.some((patch) => 'voice' in patch)).toBe(false);
  });

  it('private: the summary and the Private card never say the natural voice is used', async () => {
    await renderSetup({ settings: { interviewMode: 'private', voice: 'cloud' } });
    expect(summary()).not.toContain('natural voice is made in the cloud');
    expect(summary()).toContain('The interviewer speaks with a voice on this device');
    const privateCard = modeRadio('Private').closest('label')?.textContent ?? '';
    // Wave 6 (wave-5 ui-review m2): "The interviewer", not "It" after the Gemini Nano sentence.
    expect(privateCard).toContain('The interviewer speaks with a voice on this device.');
  });

  it('private: the Cloud row does not list the natural voice as a cloud use', async () => {
    await renderSetup({ settings: { interviewMode: 'private', voice: 'cloud' } });
    const row = screen.getByText(/Firebase is reachable/).textContent ?? '';
    expect(row).not.toContain('natural voice');
    expect(row).toMatch(/code review.*final report.*new problems/);
    cleanup();

    // Before a mode is chosen the natural voice may still be used, so it stays on the list.
    await renderSetup({ settings: { interviewMode: null, voice: 'cloud' } });
    expect(screen.getByText(/Firebase is reachable/).textContent ?? '').toMatch(/natural voice.*code review.*final report.*new problems/);
  });

  it('hybrid: the natural voice is offered and the copy says the lines can quote your code', async () => {
    await renderSetup({ settings: { interviewMode: 'private', voice: 'cloud' } });
    fireEvent.click(modeRadio('Hybrid'));
    expect(voiceRadio(/Natural cloud voice/).disabled).toBe(false);
    expect(voiceRadio(/Natural cloud voice/).checked).toBe(true);
    expect(voiceGroup().textContent ?? '').toContain('which can quote your code');
    expect(voiceGroup().textContent ?? '').not.toContain('Not used in Private mode');
    expect(summary()).toContain(HYBRID_VOICE);
  });

  it('cloud mode: the same natural-voice sentence', async () => {
    await renderSetup({ onDevice: 'unsupported', settings: { interviewMode: 'hybrid', cloudModeAccepted: true, voice: 'cloud' } });
    expect(summary()).toContain('Cloud mode');
    expect(summary()).toContain(HYBRID_VOICE);
    expect(voiceRadio(/Natural cloud voice/).disabled).toBe(false);
  });

  it('privacySummary: one rule per mode, whatever voice is stored', () => {
    for (const voice of ['cloud', 'browser'] as const) {
      const priv = privacySummary({ mode: 'private', speech: 'ready', voice, deviceVoice: true }).lines.join(' ');
      expect(priv).not.toContain('natural voice');
      expect(priv).toContain('The interviewer speaks with a voice on this device: no interviewer line is sent to an online voice.');
    }
    for (const mode of ['hybrid', 'cloud'] as const) {
      expect(privacySummary({ mode, speech: 'ready', voice: 'cloud' }).lines.join(' ')).toContain(HYBRID_VOICE);
      expect(privacySummary({ mode, speech: 'ready', voice: 'browser' }).lines.join(' ')).not.toContain('natural voice');
    }
  });
});
