// pickDeviceVoice and Speaker.deviceVoice(): does this browser have an English voice that runs on
// this device? Chrome's online voices (localService false) send the text to a speech service; Setup
// says so. (Wave 4 also tested a device-only speak() for Private mode; wave 11 removed that mode.)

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

describe('speak with localOnly', () => {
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
