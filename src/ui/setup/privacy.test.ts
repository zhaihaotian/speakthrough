import { describe, expect, it } from 'vitest';
import { privacyMode, privacySummary, startBlocker } from './privacy';

describe('privacyMode', () => {
  it('is on-device whenever the model is available, whatever was agreed before', () => {
    expect(privacyMode({ state: 'available', checking: false }, false)).toBe('device');
    expect(privacyMode({ state: 'available', checking: false }, true)).toBe('device');
  });

  it('is cloud only with consent, and blocked without it', () => {
    expect(privacyMode({ state: 'unsupported', checking: false }, true)).toBe('cloud');
    expect(privacyMode({ state: 'unsupported', checking: false }, false)).toBe('blocked');
    expect(privacyMode({ state: 'downloadable', checking: false }, false)).toBe('blocked');
  });

  it('waits for the first probe before calling it blocked', () => {
    expect(privacyMode({ state: 'not_responding', checking: true }, false)).toBe('checking');
  });
});

describe('privacySummary', () => {
  const text = (input: Parameters<typeof privacySummary>[0]) => privacySummary(input).lines.join(' ');

  it('on-device: words stay here; names the two cloud uploads', () => {
    const summary = privacySummary({ mode: 'device', speech: 'ready', voice: 'browser' });
    expect(summary.label).toBe('On-device mode');
    const all = summary.lines.join(' ');
    expect(all).toContain('Your voice, what you type and your code are processed on this laptop');
    expect(all).toContain('once it passes every hidden test');
    expect(all).toContain('only after you approve exactly what is sent');
    expect(all).not.toContain('natural voice');
  });

  it('on-device without the speech pack: does not claim the voice stays here', () => {
    const all = text({ mode: 'device', speech: 'installable', voice: 'browser' });
    expect(all).not.toContain('Your voice, what you type');
    expect(all).toContain("online speech service");
  });

  it('cloud: says plainly that words and code are sent', () => {
    const summary = privacySummary({ mode: 'cloud', speech: 'ready', voice: 'cloud' });
    expect(summary.label).toBe('Cloud mode');
    const all = summary.lines.join(' ');
    expect(all).toContain('are sent to Gemini in the cloud');
    expect(all).toContain('only the text is sent');
    expect(all).toContain('natural voice is made in the cloud');
    expect(all).not.toContain('on this laptop while you practice');
  });

  it('never claims privacy before a mode is settled', () => {
    expect(text({ mode: 'blocked', speech: 'ready', voice: 'cloud' })).not.toMatch(/stay|sent to Gemini/);
    expect(privacySummary({ mode: 'checking', speech: 'checking', voice: 'cloud' }).label).toBe('Checking');
  });
});

describe('startBlocker', () => {
  it('is null only with a problem and a settled mode', () => {
    expect(startBlocker({ hasProblem: true, mode: 'device', modelState: 'available' })).toBeNull();
    expect(startBlocker({ hasProblem: true, mode: 'cloud', modelState: 'unsupported' })).toBeNull();
  });

  it('names each missing step', () => {
    expect(startBlocker({ hasProblem: false, mode: 'device', modelState: 'available' })).toBe('To start: pick a problem.');
    expect(startBlocker({ hasProblem: true, mode: 'blocked', modelState: 'unsupported' })).toContain('tick the cloud mode box');
    expect(startBlocker({ hasProblem: true, mode: 'blocked', modelState: 'downloadable' })).toContain('download the on-device model or tick');
    expect(startBlocker({ hasProblem: false, mode: 'blocked', modelState: 'unavailable' })).toMatch(/pick a problem, and tick/);
    expect(startBlocker({ hasProblem: true, mode: 'checking', modelState: 'not_responding' })).toBe('Checking this laptop…');
    expect(startBlocker({ hasProblem: false, problemLoading: true, mode: 'device', modelState: 'available' })).toBe('Loading your saved problems…');
  });
});
