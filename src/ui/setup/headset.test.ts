// Wave 6, lead decision 7 (package ui): which device labels look like a headset.
import { describe, expect, it } from 'vitest';
import { headsetInUse, looksLikeHeadset } from './headset';
import type { AudioDeviceRow } from './headset';

describe('wave 6 decision 7 (ui): looksLikeHeadset', () => {
  const worn = [
    'Headset Microphone (Realtek(R) Audio)',
    'Headphones - Built-in Audio Analog Stereo',
    'Default - Headphone (USB Audio)',
    'USB Earphone',
    'Wired Earbuds Mic',
    'Galaxy Buds2 Pro',
    'Pixel Buds A-Series',
    "Ana's AirPods Pro",
    'EarPods (Wired)',
    'Headset (WH-1000XM4 Hands-Free AG Audio)',
    'WF-1000XM5',
    'WF-C500',
    'WH-CH720N',
    'Headset Earphone (Realtek(R) Audio)',
    'Bose QuietComfort 45',
    'Bose QC35 II',
    'Beats Studio Pro',
    'Powerbeats Pro',
    'Jabra Evolve2 65',
    'Jabra Elite 85t',
    'Poly Voyager 4220',
    'Plantronics Blackwire 3220 Series',
    'SteelSeries Arctis 7',
    'HyperX Cloud II',
    'OpenComm by Shokz',
    'head-set (bluetooth)',
  ];
  for (const label of worn) {
    it(`a headset: ${label}`, () => expect(looksLikeHeadset(label)).toBe(true));
  }

  const notWorn = [
    '',
    '   ',
    'MacBook Pro Microphone',
    'MacBook Pro Speakers',
    'Built-in Audio Analog Stereo',
    'Default - Microphone Array (Intel Smart Sound)',
    'Jabra Speak 510',
    'Bose SoundLink Mini',
    'Blue Yeti Stereo Microphone',
    'HDMI / DisplayPort 1 Output',
    'Studio Display Speakers',
    'Logitech BRIO',
    'Rosebuds Speaker',
    // Wave 6 review M1: the stock Windows laptop output keeps this name with nothing plugged in.
    'Speakers / Headphones (Realtek(R) Audio)',
    'Default - Speakers / Headphones (Realtek(R) Audio)',
    'Speakers/Headphones (IDT High Definition Audio CODEC)',
    // Wave 6 review m2: a "WF-" token that is not a Sony model.
    'HDMI Output (WF-2000 monitor)',
  ];
  for (const label of notWorn) {
    it(`not a headset: "${label}"`, () => expect(looksLikeHeadset(label)).toBe(false));
  }
});

const row = (kind: string, label: string, deviceId = label || 'x'): AudioDeviceRow => ({ kind, deviceId, label });

describe('wave 6 decision 7 (ui): headsetInUse', () => {
  it('review M1: a Windows laptop on its Realtek speakers gives no hint', () => {
    expect(headsetInUse([
      row('audioinput', 'Default - Microphone Array (Realtek(R) Audio)', 'default'),
      row('audiooutput', 'Default - Speakers / Headphones (Realtek(R) Audio)', 'default'),
    ])).toBe(false);
  });

  it('no permission: every label is empty, so no hint', () => {
    expect(headsetInUse([row('audioinput', '', 'default'), row('audiooutput', '', 'default'), row('audioinput', '', 'a1')])).toBe(false);
  });

  it('an empty list (no devices or no access) gives no hint', () => {
    expect(headsetInUse([])).toBe(false);
  });

  it('the default microphone is a headset', () => {
    expect(headsetInUse([row('audioinput', 'Default - Jabra Evolve2 65', 'default'), row('audiooutput', 'Default - Speakers', 'default')])).toBe(true);
  });

  it('the default output is a headset while the microphone is built in', () => {
    expect(headsetInUse([row('audioinput', 'Default - Built-in Microphone', 'default'), row('audiooutput', 'Default - AirPods Pro', 'default')])).toBe(true);
  });

  it('a headset that is connected but not the default does not count', () => {
    expect(headsetInUse([
      row('audioinput', 'Default - Built-in Microphone', 'default'),
      row('audioinput', 'Headset Microphone', 'h1'),
      row('audiooutput', 'Default - Speakers', 'default'),
      row('audiooutput', 'Headphones', 'h2'),
    ])).toBe(false);
  });

  it('without default rows (other browsers), any audio device counts', () => {
    expect(headsetInUse([row('audioinput', 'Built-in Microphone'), row('audioinput', 'USB Headset')])).toBe(true);
  });

  it('a camera called "headset" is not an audio device', () => {
    expect(headsetInUse([row('videoinput', 'Headset Cam')])).toBe(false);
  });
});
