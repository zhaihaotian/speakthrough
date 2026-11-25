import { describe, expect, it } from 'vitest';
import { AGREE_CLOUD, CLOUD_MISS, privacyMode, privacySummary, startBlocker } from './privacy';

const ready = { state: 'available' as const, checking: false };

describe('privacyMode', () => {
  it('is hybrid whenever the model is available, whatever was agreed before', () => {
    expect(privacyMode(ready, { cloudModeAccepted: false })).toBe('hybrid');
    expect(privacyMode(ready, { cloudModeAccepted: true })).toBe('hybrid');
  });

  it('without the model, it is cloud mode only with the consent given in that situation', () => {
    const none = { state: 'unsupported' as const, checking: false };
    expect(privacyMode(none, { cloudModeAccepted: true })).toBe('cloud');
    expect(privacyMode(none, { cloudModeAccepted: false })).toBe('unchosen');
    expect(privacyMode({ state: 'downloadable', checking: false }, { cloudModeAccepted: false })).toBe('unchosen');
    expect(privacyMode({ state: 'downloading', checking: false }, { cloudModeAccepted: true })).toBe('cloud');
  });

  it('waits for the first probe before deciding', () => {
    const probing = { state: 'not_responding' as const, checking: true };
    expect(privacyMode(probing, { cloudModeAccepted: true })).toBe('checking');
    expect(privacyMode({ state: 'not_responding', checking: false }, { cloudModeAccepted: true })).toBe('cloud');
  });
});

describe('privacySummary', () => {
  const text = (input: Parameters<typeof privacySummary>[0]) => privacySummary(input).lines.join(' ');

  it('cloud: says "no on-device model" only when that is known, not for a model that is downloading or slow', () => {
    expect(text({ mode: 'cloud', speech: 'ready', voice: 'browser', noModelHere: true })).toContain('This laptop has no on-device model');
    const notReady = text({ mode: 'cloud', speech: 'ready', voice: 'browser', noModelHere: false });
    expect(notReady).not.toContain('has no on-device model');
    expect(notReady).toContain('Without a ready on-device model, what you say and type');
  });

  it('hybrid: says the text, code and test results go to the cloud per turn, and the voice does not (rule 8 a)', () => {
    const summary = privacySummary({ mode: 'hybrid', speech: 'ready', voice: 'browser' });
    expect(summary.label).toBe('Hybrid mode');
    const all = summary.lines.join(' ');
    expect(all).toContain('its text, your code and your test results are sent to Gemini in the cloud');
    expect(all).toContain('Your voice never leaves this device');
    expect(all).not.toMatch(/never uploaded|nothing leaves this device/i);
  });

  it('wave 11: hybrid says what a cloud miss does now, and never that built-in replies take over', () => {
    const all = text({ mode: 'hybrid', speech: 'ready', voice: 'cloud' });
    expect(all).toContain('If the cloud does not answer in time, the interviewer says nothing and a note on the screen tells you.');
    expect(CLOUD_MISS).toBe('If the cloud does not answer in time, the interviewer says nothing and a note on the screen tells you.');
    for (const mode of ['hybrid', 'cloud', 'checking', 'unchosen'] as const) {
      expect(text({ mode, speech: 'ready', voice: 'cloud' })).not.toMatch(/built-in|take over|Private/);
    }
  });

  it('does not claim the voice stays here when the browser may use its online speech service', () => {
    for (const mode of ['hybrid', 'cloud'] as const) {
      for (const speech of ['installable', 'online', 'unknown'] as const) {
        const all = text({ mode, speech, voice: 'browser' });
        expect(all).not.toContain('Your voice never leaves this device');
        expect(all).toContain('online speech service');
      }
    }
  });

  it('cloud: says plainly that words and code are sent (rule 8 d)', () => {
    const summary = privacySummary({ mode: 'cloud', speech: 'ready', voice: 'cloud' });
    expect(summary.label).toBe('Cloud mode');
    const all = summary.lines.join(' ');
    expect(all).toContain('are sent to Gemini in the cloud');
    expect(all).toContain('natural voice is made in the cloud');
    expect(all).not.toContain('processed here');
  });

  it('never claims privacy before a mode is settled', () => {
    for (const mode of ['unchosen', 'checking'] as const) {
      expect(text({ mode, speech: 'ready', voice: 'cloud' })).not.toMatch(/stays|never leaves|sent to Gemini/);
    }
    expect(text({ mode: 'unchosen', speech: 'ready', voice: 'cloud' }))
      .toBe('Without a ready on-device model the interviewer runs on Gemini in the cloud, and only if you agree under “How the interviewer runs”.');
    expect(text({ mode: 'checking', speech: 'checking', voice: 'cloud' })).toBe('Checking whether this laptop can run the on-device model…');
    expect(privacySummary({ mode: 'checking', speech: 'checking', voice: 'cloud' }).label).toBe('Checking');
  });
});

describe('startBlocker', () => {
  it('is null only with a problem and a usable mode', () => {
    for (const mode of ['hybrid', 'cloud'] as const) {
      expect(startBlocker({ hasProblem: true, mode })).toBeNull();
    }
  });

  it('wave 11: without a usable model, asks for the cloud-mode agreement', () => {
    expect(startBlocker({ hasProblem: true, mode: 'unchosen' })).toBe(AGREE_CLOUD);
    expect(AGREE_CLOUD).toBe('To start: agree to cloud mode under “How the interviewer runs”.');
    expect(startBlocker({ hasProblem: false, mode: 'unchosen' }))
      .toBe('To start: pick a problem, and agree to cloud mode under “How the interviewer runs”.');
  });

  it('names each missing step', () => {
    expect(startBlocker({ hasProblem: false, mode: 'hybrid' })).toBe('To start: pick a problem.');
    expect(startBlocker({ hasProblem: true, mode: 'checking' })).toBe('Checking this laptop…');
    expect(startBlocker({ hasProblem: false, problemLoading: true, mode: 'hybrid' })).toBe('Loading your saved problems…');
  });
});
