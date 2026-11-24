import { describe, expect, it } from 'vitest';
import { privacyMode, privacySummary, shownMode, startBlocker } from './privacy';

const ready = { state: 'available' as const, checking: false };

describe('privacyMode', () => {
  it('follows the chosen mode whenever the model is available, whatever was agreed before', () => {
    expect(privacyMode(ready, { cloudModeAccepted: false, interviewMode: 'private' })).toBe('private');
    expect(privacyMode(ready, { cloudModeAccepted: true, interviewMode: 'hybrid' })).toBe('hybrid');
    expect(privacyMode(ready, { cloudModeAccepted: true, interviewMode: null })).toBe('unchosen');
  });

  it('without the model, Hybrid is cloud mode and needs the consent given in that situation', () => {
    const none = { state: 'unsupported' as const, checking: false };
    expect(privacyMode(none, { cloudModeAccepted: true, interviewMode: 'hybrid' })).toBe('cloud');
    expect(privacyMode(none, { cloudModeAccepted: false, interviewMode: 'hybrid' })).toBe('unchosen');
    expect(privacyMode(none, { cloudModeAccepted: true, interviewMode: null })).toBe('unchosen');
    expect(privacyMode({ state: 'downloadable', checking: false }, { cloudModeAccepted: true, interviewMode: 'private' })).toBe('blocked');
  });

  it('waits for the first probe before deciding', () => {
    const probing = { state: 'not_responding' as const, checking: true };
    expect(privacyMode(probing, { cloudModeAccepted: true, interviewMode: 'hybrid' })).toBe('checking');
    expect(privacyMode({ state: 'not_responding', checking: false }, { cloudModeAccepted: true, interviewMode: 'hybrid' })).toBe('cloud');
  });

  it('shows Hybrid as chosen on a laptop without the model only with the consent', () => {
    const none = { state: 'unavailable' as const, checking: false };
    expect(shownMode(none, { cloudModeAccepted: false, interviewMode: 'hybrid' })).toBeNull();
    expect(shownMode(none, { cloudModeAccepted: true, interviewMode: 'hybrid' })).toBe('hybrid');
    expect(shownMode(none, { cloudModeAccepted: true, interviewMode: 'private' })).toBeNull();
    expect(shownMode(ready, { cloudModeAccepted: false, interviewMode: 'private' })).toBe('private');
  });
});

describe('privacySummary', () => {
  const text = (input: Parameters<typeof privacySummary>[0]) => privacySummary(input).lines.join(' ');

  it('private: words stay here; names the two cloud uploads (rule 8 b and c)', () => {
    const summary = privacySummary({ mode: 'private', speech: 'ready', voice: 'browser' });
    expect(summary.label).toBe('Private mode');
    const all = summary.lines.join(' ');
    // Wave 4 decision 1: Gemini Nano does not word replies; layer 1's rules do.
    // Wave 5 decision 7: "no AI model" only until the pass (the cloud check's sentence may follow).
    expect(all).toContain("Until your code passes every hidden test, the interviewer's replies come from built-in rules, and no AI model writes them.");
    expect(all).toContain('Your voice never leaves this device');
    expect(all).toContain('Of what you say, type and code, two things go to the cloud');
    expect(all).toContain('once it passes every hidden test');
    expect(all).toContain('only after you approve exactly what is sent');
    expect(all).not.toContain('natural voice');
  });

  it('private: the two-uploads sentence stays scoped, and the cloud voice is never used', () => {
    for (const voice of ['cloud', 'browser'] as const) {
      const all = text({ mode: 'private', speech: 'ready', voice });
      expect(all).toContain(`Of what you say, type and code, two things go to the cloud: your code with the problem once it passes every hidden test, for a complexity check; and the final report, only after you approve exactly what is sent.`);
      expect(all).not.toMatch(/(^|\. )Two things go to the cloud/);
    }
    // Lead decision 1: Private mode never uses the cloud voice, even when it is the stored choice.
    expect(text({ mode: 'private', speech: 'ready', voice: 'cloud' })).not.toContain('natural voice');
    // Wave 4 decision 2: a voice on this device, or text only; never an online voice.
    expect(text({ mode: 'private', speech: 'ready', voice: 'cloud', deviceVoice: true })).toContain('a voice on this device');
  });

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

  it('does not claim the voice stays here when the browser may use its online speech service', () => {
    for (const mode of ['private', 'hybrid', 'cloud'] as const) {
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
    for (const mode of ['unchosen', 'blocked', 'checking'] as const) {
      expect(text({ mode, speech: 'ready', voice: 'cloud' })).not.toMatch(/stays|never leaves|sent to Gemini/);
    }
    expect(text({ mode: 'blocked', speech: 'ready', voice: 'cloud', noModelHere: true })).toContain('this laptop cannot run it');
    expect(privacySummary({ mode: 'checking', speech: 'checking', voice: 'cloud' }).label).toBe('Checking');
  });
});

describe('startBlocker', () => {
  it('is null only with a problem and a usable mode', () => {
    for (const mode of ['private', 'hybrid', 'cloud'] as const) {
      expect(startBlocker({ hasProblem: true, mode, modelState: 'available' })).toBeNull();
    }
  });

  it('A23: asks for a mode before anything else once a problem is picked', () => {
    expect(startBlocker({ hasProblem: true, mode: 'unchosen', modelState: 'available' })).toBe('Choose how the interviewer runs.');
    expect(startBlocker({ hasProblem: false, mode: 'unchosen', modelState: 'available' }))
      .toBe('To start: pick a problem, and choose how the interviewer runs.');
  });

  it('names each missing step', () => {
    expect(startBlocker({ hasProblem: false, mode: 'private', modelState: 'available' })).toBe('To start: pick a problem.');
    expect(startBlocker({ hasProblem: true, mode: 'checking', modelState: 'not_responding' })).toBe('Checking this laptop…');
    expect(startBlocker({ hasProblem: false, problemLoading: true, mode: 'private', modelState: 'available' })).toBe('Loading your saved problems…');
  });

  it('names a step the user can actually take when Private was chosen and the model is not usable', () => {
    const step = (modelState: Parameters<typeof startBlocker>[0]['modelState'], downloading = false) =>
      startBlocker({ hasProblem: true, mode: 'blocked', modelState, downloading });
    expect(step('downloadable')).toBe('To start: download the on-device model, or choose Hybrid.');
    expect(step('downloadable', true)).toBe('To start: wait for the model download to finish, or choose Hybrid.');
    expect(step('downloading')).toBe('To start: wait for the model download to finish, or choose Hybrid.');
    expect(step('not_responding')).toBe('To start: retry the on-device model, or choose Hybrid.');
    expect(step('unsupported')).toBe('To start: choose Hybrid (Private needs an on-device model).');
  });
});
