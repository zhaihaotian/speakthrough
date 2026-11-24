// Wave 4, decision 2 (speaker side): in private mode a line is read only by a voice that runs on
// this device. Chrome's online voices (localService false) send the text to a speech service, so
// with only those the line is not spoken at all; deviceVoice() tells Setup and the room which case
// this browser is in.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pickDeviceVoice } from './browserVoice';
import { VOICES } from './testing/fakeAudio';
import { flushMicrotasks } from './testing/fakeClock';
import { createSpeakerHarness } from './testing/speakerHarness';
import type { SpeakerHarness } from './testing/speakerHarness';

let h: SpeakerHarness;

beforeEach(() => {
  h = createSpeakerHarness();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('pickDeviceVoice', () => {
  it('takes only an English voice on this device, en-US first', () => {
    expect(pickDeviceVoice([VOICES.usNetwork, VOICES.gbLocal, VOICES.usLocal])).toBe(VOICES.usLocal);
    expect(pickDeviceVoice([VOICES.usNetwork, VOICES.gbLocal])).toBe(VOICES.gbLocal);
  });

  it('is null with only online English voices (the measured Linux Chrome) or no English voice', () => {
    expect(pickDeviceVoice([VOICES.usNetwork, VOICES.gbNetwork, VOICES.zhLocal])).toBeNull();
    expect(pickDeviceVoice([])).toBeNull();
  });
});

describe('speak with deviceOnly', () => {
  it('reads the line with the voice on this device, never the cloud voice', async () => {
    h.synth.voices = [VOICES.usNetwork, VOICES.gbLocal];
    const line = h.say('Tell me about `dp`.', { deviceOnly: true });
    await h.clock.advanceAsync(5000);
    expect(h.voice.calls).toEqual([]);
    expect(h.contextsCreated).toBe(0);
    expect(h.synth.spoken.map((s) => s.voice)).toEqual([VOICES.gbLocal]);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });
  });

  it('with only online voices: resolves at once with voice none, no audio, no network', async () => {
    h.synth.voices = [VOICES.usNetwork, VOICES.gbNetwork];
    const line = h.say('Line 10 crashes.', { deviceOnly: true });
    await flushMicrotasks();
    expect(line.result()).toEqual({ voice: 'none', interrupted: false });
    expect(h.synth.spoken).toEqual([]);
    expect(h.voice.calls).toEqual([]);
    expect(h.contextsCreated).toBe(0);
    expect(h.speaker.state).toBe('idle');
    expect(h.states).not.toContain('speaking');
  });

  it('wins over the cloud mode and over localOnly false', async () => {
    h.synth.voices = [VOICES.usNetwork];
    h.speaker.setVoice('cloud');
    const line = h.say('Hello.', { deviceOnly: true, localOnly: false });
    await h.clock.advanceAsync(3000);
    expect(h.voice.calls).toEqual([]);
    expect(h.synth.spoken).toEqual([]);
    expect(line.result()).toEqual({ voice: 'none', interrupted: false });
  });

  it('waits for a voice list that loads late, then uses a device voice from it', async () => {
    h.synth.voices = [];
    const line = h.say('Hello.', { deviceOnly: true });
    await h.clock.advanceAsync(300);
    expect(line.result()).toBeNull();
    h.synth.voices = [VOICES.usNetwork, VOICES.usLocal];
    await h.clock.advanceAsync(3000);
    expect(h.synth.spoken.map((s) => s.voice)).toEqual([VOICES.usLocal]);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });
  });

  it('never speaks with the default voice when the list stays empty', async () => {
    h.synth.voices = [];
    const line = h.say('Hello.', { deviceOnly: true });
    await h.clock.advanceAsync(2500);
    expect(h.synth.spoken).toEqual([]);
    expect(line.result()).toEqual({ voice: 'none', interrupted: false });
    expect(h.speaker.state).toBe('idle');
  });

  it('a line stopped while it waits for the voice list stays silent', async () => {
    h.synth.voices = [];
    const line = h.say('Hello.', { deviceOnly: true });
    await h.clock.advanceAsync(100);
    h.speaker.stop();
    h.synth.voices = [VOICES.usLocal];
    await h.clock.advanceAsync(3000);
    expect(h.synth.spoken).toEqual([]);
    expect(line.result()).toEqual({ voice: 'none', interrupted: true });
  });

  it('localOnly keeps its meaning: not the cloud voice, an online browser voice is allowed', async () => {
    h.synth.voices = [VOICES.usNetwork];
    const line = h.say('Hello.', { localOnly: true });
    await h.clock.advanceAsync(3000);
    expect(h.voice.calls).toEqual([]);
    expect(h.synth.spoken.map((s) => s.voice)).toEqual([VOICES.usNetwork]);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });
  });
});

describe('deviceVoice()', () => {
  it('true when the browser has an English voice on this device', async () => {
    h.synth.voices = [VOICES.usNetwork, VOICES.gbLocal];
    await expect(h.speaker.deviceVoice()).resolves.toBe(true);
  });

  it('false with only online English voices', async () => {
    h.synth.voices = [VOICES.usNetwork, VOICES.gbNetwork, VOICES.zhLocal];
    await expect(h.speaker.deviceVoice()).resolves.toBe(false);
  });

  it('false when the browser has no speechSynthesis', async () => {
    const speaker = h.another({ synth: () => null });
    await expect(speaker.deviceVoice()).resolves.toBe(false);
  });

  it('waits for a list that loads late', async () => {
    h.synth.voices = [];
    let answer: boolean | null = null;
    void h.speaker.deviceVoice().then((v) => { answer = v; });
    await h.clock.advanceAsync(500);
    expect(answer).toBeNull();
    h.synth.voices = [VOICES.usLocal];
    await h.clock.advanceAsync(300);
    expect(answer).toBe(true);
  });

  it('a list that is still empty after about 2 s counts as no device voice', async () => {
    h.synth.voices = [];
    let answer: boolean | null = null;
    void h.speaker.deviceVoice().then((v) => { answer = v; });
    await h.clock.advanceAsync(1900);
    expect(answer).toBeNull();
    await h.clock.advanceAsync(200);
    expect(answer).toBe(false);
  });

  it('caches the answer once the list is known', async () => {
    h.synth.voices = [VOICES.usLocal];
    const first = h.speaker.deviceVoice();
    await expect(first).resolves.toBe(true);
    h.synth.voices = [VOICES.usNetwork];
    expect(h.speaker.deviceVoice()).toBe(first);
  });

  it('looks again after a timeout on an empty list', async () => {
    h.synth.voices = [];
    const first = h.speaker.deviceVoice();
    await h.clock.advanceAsync(2100);
    await expect(first).resolves.toBe(false);
    h.synth.voices = [VOICES.usLocal];
    await expect(h.speaker.deviceVoice()).resolves.toBe(true);
  });

  it('answers at once on the voiceschanged event, without waiting for the next poll', async () => {
    h.synth.voices = [];
    let answer: boolean | null = null;
    void h.speaker.deviceVoice().then((v) => { answer = v; });
    await h.clock.advanceAsync(10);
    h.synth.voices = [VOICES.gbLocal];
    h.synth.fireVoicesChanged();
    await flushMicrotasks();
    expect(answer).toBe(true);
  });
});
