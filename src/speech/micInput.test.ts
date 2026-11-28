// The interview's microphone: one capture opened in the Start click, its VAD and its clips.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MicState, SpeechInput } from '@/contracts';
import { CAPTURE_REASONS } from './capture/capture';
import { createMicInputWith } from './micInput';
import { readWav } from './testing/wav';
import { FakeMic } from './testing/fakeCapture';
import type { FakeMicOptions } from './testing/fakeCapture';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';

let clock: FakeClock;
let mic: FakeMic;

function make(opts: FakeMicOptions = {}): SpeechInput {
  mic = new FakeMic(clock, opts);
  return createMicInputWith({ now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, capture: mic.deps() });
}

function states(speech: SpeechInput): MicState[] {
  const out: MicState[] = [];
  speech.on('state', (s) => { out.push(s); });
  return out;
}

/** start() in a click, then the first audio through the worklet. */
async function startLive(speech: SpeechInput): Promise<void> {
  const started = speech.start();
  await flushMicrotasks();
  mic.feed(100, 0, 0.001);
  await started;
}

beforeEach(() => {
  clock = new FakeClock();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('the microphone opens in the Start click', () => {
  it('getUserMedia once, and the AudioContext created and resumed in the same synchronous click', async () => {
    const speech = make({ contextState: 'suspended' });
    const seen = states(speech);
    const started = speech.start();
    expect(mic.log).toEqual(['getUserMedia', 'context', 'resume']);
    expect(mic.gumCalls).toEqual([{ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }]);
    expect(speech.state).toBe('starting');
    await flushMicrotasks();
    mic.feed(100, 0, 0.001);
    await started;
    expect(speech.state).toBe('listening');
    expect(seen).toEqual(['starting', 'listening']);
  });

  it('start() twice while starting opens one track and both calls settle', async () => {
    const speech = make();
    const a = speech.start();
    const b = speech.start();
    await flushMicrotasks();
    mic.feed(100, 0, 0.001);
    await Promise.all([a, b]);
    expect(mic.gumCalls).toHaveLength(1);
    await speech.start();
    expect(mic.gumCalls).toHaveLength(1);
  });

  it('a refused microphone is the denied state, with no problem text', async () => {
    const speech = make({ gum: 'deny' });
    await speech.start();
    expect(speech.state).toBe('denied');
    expect(speech.problem).toBeNull();
  });

  it.each([
    ['fail', CAPTURE_REASONS.micFailed],
    ['none', CAPTURE_REASONS.noMediaDevices],
  ] as const)('getUserMedia %s is an error with a plain reason', async (gum, reason) => {
    const speech = make({ gum });
    await speech.start();
    expect(speech.state).toBe('error');
    expect(speech.problem).toBe(reason);
  });

  it('the audio recorder failing is an error, and the room is not heard', async () => {
    const speech = make({ addModule: 'reject' });
    await speech.start();
    expect(speech.state).toBe('error');
    expect(speech.problem).toBe(CAPTURE_REASONS.workletFailed);
  });

  it('a context that never delivers audio is an error after 2.5 s', async () => {
    const speech = make();
    const started = speech.start();
    await flushMicrotasks();
    await clock.advanceAsync(2500);
    await started;
    expect(speech.state).toBe('error');
    expect(speech.problem).toBe(CAPTURE_REASONS.noAudio);
  });

  it('start() waits while the permission prompt is open and settles when it is answered', async () => {
    const speech = make({ gum: 'hang' });
    let settled = false;
    const started = speech.start().then(() => { settled = true; });
    await clock.advanceAsync(10_000);
    expect(settled).toBe(false);
    expect(speech.state).toBe('starting');
    mic.grant();
    await flushMicrotasks();
    mic.feed(100, 0, 0.001);
    await started;
    expect(speech.state).toBe('listening');
  });

  it('the track ending (unplugged) is an error; start() again lets the old track go and opens a new one', async () => {
    const speech = make();
    await startLive(speech);
    const first = mic.track;
    first.fireEnded();
    expect(speech.state).toBe('error');
    expect(speech.problem).toBe(CAPTURE_REASONS.ended);
    await startLive(speech);
    expect(mic.gumCalls).toHaveLength(2);
    expect(mic.track).not.toBe(first);
    expect(speech.state).toBe('listening');
    expect(speech.problem).toBeNull();
  });

  it('stop() ends the track; the next start() asks for a new one', async () => {
    const speech = make();
    await startLive(speech);
    const track = mic.track;
    speech.stop();
    expect(track.stopCalls).toBe(1);
    expect(speech.state).toBe('off');
    expect(await speech.clip(0, clock.now())).toBeNull();
    await startLive(speech);
    expect(mic.gumCalls).toHaveLength(2);
  });
});

describe('voice activity and clips over the owned track', () => {
  it('voice events and lastVoiceAt come from the energy VAD', async () => {
    const speech = make();
    const voice: boolean[] = [];
    speech.on('voice', (v) => { voice.push(v); });
    await startLive(speech);
    mic.feed(1000, 0, 0.001);
    mic.feed(400, 0.3, 0.001);
    const spokeUntil = clock.now();
    mic.feed(600, 0, 0.001);
    expect(voice).toEqual([true, false]);
    expect(Math.abs(speech.lastVoiceAt() - spokeUntil)).toBeLessThan(25);
  });

  it('while the interviewer speaks (paused) no voice counts; pauses are counted', async () => {
    const speech = make();
    const voice: boolean[] = [];
    speech.on('voice', (v) => { voice.push(v); });
    await startLive(speech);
    mic.feed(1000, 0, 0.001);
    speech.pause('tts');
    speech.pause('tts');
    expect(speech.state).toBe('paused');
    mic.feed(1000, 0.3, 0.001);
    speech.resume('tts');
    expect(speech.state).toBe('paused');
    mic.feed(500, 0.3, 0.001);
    expect(voice).toEqual([]);
    expect(speech.lastVoiceAt()).toBe(0);
    speech.resume('tts');
    speech.resume('tts');
    expect(speech.state).toBe('listening');
    mic.feed(500, 0, 0.001);
    mic.feed(400, 0.3, 0.001);
    expect(voice).toEqual([true]);
  });

  it('clip() cuts the owned audio by performance.now() times as a 16 kHz mono WAV', async () => {
    const speech = make();
    await startLive(speech);
    mic.feed(3000, 0.2, 0.001);
    const now = clock.now();
    const blob = await speech.clip(now - 2000, now - 1000);
    expect(blob?.type).toBe('audio/wav');
    const wav = readWav(new Uint8Array(await blob!.arrayBuffer()));
    expect(wav?.format).toMatchObject({ sampleRate: 16_000, channels: 1, bitsPerSample: 16 });
    // 1 s at 16 kHz, give or take the sample that straddles a border.
    expect(Math.abs(wav!.samples.byteLength / 2 - 16_000)).toBeLessThanOrEqual(1);
  });

  it('a pause made before the microphone opened holds once it is live', async () => {
    const speech = make();
    speech.pause('tts');
    await startLive(speech);
    expect(speech.state).toBe('paused');
    speech.resume('tts');
    expect(speech.state).toBe('listening');
  });
});
