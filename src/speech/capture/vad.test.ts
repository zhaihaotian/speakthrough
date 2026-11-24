import { describe, expect, it } from 'vitest';
import { pseudoNoise } from '../testing/fakeCapture';
import { EnergyVad } from './vad';

const RATE = 16_000;

/** Feeds `ms` of a 220 Hz sine (+ noise) starting at `t0`, in 20 ms pushes; returns the end time. */
function feed(vad: EnergyVad, t0: number, ms: number, level: number, noise = 0): number {
  let t = t0;
  let i = Math.round(t0 * 16);
  for (let done = 0; done < ms; done += 20) {
    const samples = new Float32Array(320);
    for (let k = 0; k < 320; k++, i++) samples[k] = level * Math.sin((2 * Math.PI * 220 * i) / RATE) + noise * pseudoNoise(i);
    t += 20;
    vad.push(samples, t);
  }
  return t;
}

function setup(): { vad: EnergyVad; events: { at: number; active: boolean }[]; now: { t: number } } {
  const now = { t: 0 };
  const events: { at: number; active: boolean }[] = [];
  const vad = new EnergyVad((active) => { events.push({ at: now.t, active }); });
  return { vad, events, now };
}

describe('energy VAD', () => {
  it('needs 100 ms of voice before it says voice (attack): a 60 ms click does not count', () => {
    const { vad, events } = setup();
    let t = feed(vad, 0, 1000, 0, 0.001);
    t = feed(vad, t, 60, 0.3, 0.001);
    t = feed(vad, t, 500, 0, 0.001);
    expect(events).toEqual([]);
    expect(vad.lastVoiceAt).toBe(0);
    const start = t;
    t = feed(vad, t, 80, 0.3, 0.001);
    expect(vad.active).toBe(false);
    t = feed(vad, t, 20, 0.3, 0.001);
    expect(vad.active).toBe(true);
    expect(vad.lastVoiceAt).toBe(start + 100);
    expect(events.map((e) => e.active)).toEqual([true]);
  });

  it('keeps voice through 300 ms gaps between words (hangover); lastVoiceAt is the end of the last voiced frame', () => {
    const { vad, events } = setup();
    let t = feed(vad, 0, 1000, 0, 0.001);
    t = feed(vad, t, 400, 0.3, 0.001);
    const firstWordEnd = t;
    t = feed(vad, t, 280, 0, 0.001); // a gap between words
    expect(vad.active).toBe(true);
    expect(vad.lastVoiceAt).toBe(firstWordEnd);
    t = feed(vad, t, 300, 0.3, 0.001);
    const lastWordEnd = t;
    t = feed(vad, t, 280, 0, 0.001);
    expect(vad.active).toBe(true);
    feed(vad, t, 20, 0, 0.001);
    expect(vad.active).toBe(false);
    expect(vad.lastVoiceAt).toBe(lastWordEnd);
    expect(events.map((e) => e.active)).toEqual([true, false]);
  });

  it('adapts the floor to a noisy room: steady fan noise is not voice, speech over it is', () => {
    const { vad, events } = setup();
    // Noise at an RMS (about 0.06) well above the absolute minimum.
    let t = feed(vad, 0, 4000, 0, 0.1);
    expect(events).toEqual([]);
    expect(vad.floor).toBeGreaterThan(0.03);
    t = feed(vad, t, 300, 0.6, 0.1);
    expect(vad.active).toBe(true);
    // A room that gets quieter lowers the floor within the window.
    feed(vad, t, 4000, 0, 0.002);
    expect(vad.floor).toBeLessThan(0.005);
  });

  it('never calls quiet digital silence or a tiny hum voice (absolute minimum)', () => {
    const { vad, events } = setup();
    let t = feed(vad, 0, 1000, 0, 0);
    t = feed(vad, t, 1000, 0.004, 0);
    expect(events).toEqual([]);
    expect(t).toBe(2000);
  });

  it('while gated (interviewer speaking, Chinese hold) voice updates nothing and emits nothing', () => {
    const { vad, events } = setup();
    let t = feed(vad, 0, 1000, 0, 0.001);
    t = feed(vad, t, 200, 0.3, 0.001);
    expect(events.map((e) => e.active)).toEqual([true]);
    const before = vad.lastVoiceAt;
    vad.setGate(true);
    // Entering the gate closes the open voice once.
    expect(events.map((e) => e.active)).toEqual([true, false]);
    t = feed(vad, t, 2000, 0.3, 0.001);
    expect(vad.lastVoiceAt).toBe(before);
    expect(events).toHaveLength(2);
    vad.setGate(false);
    t = feed(vad, t, 100, 0.3, 0.001);
    expect(vad.active).toBe(true);
    expect(vad.lastVoiceAt).toBe(t);
  });
});
