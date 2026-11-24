import { beforeEach, describe, expect, it } from 'vitest';
import { fromAudioBuffer, playVoice, toAudioBuffer } from './cloudPlayer';
import type { PcmAudio } from './pcm';
import { FakeAudioBuffer, FakeAudioContext } from './testing/fakeAudio';
import { FakeClock } from './testing/fakeClock';
import type { VoiceJob, VoiceListener } from './voiceStore';

const tone = (ms: number, sampleRate = 24_000): PcmAudio => ({
  sampleRate,
  channels: [new Float32Array(Math.round((sampleRate * ms) / 1000)).fill(0.25)],
});

/** A voice job the test feeds by hand. */
function manualJob(parts: PcmAudio[] = [], status: VoiceJob['status'] = 'loading') {
  const listeners = new Set<VoiceListener>();
  const job = {
    text: 'line',
    parts,
    status,
    subscribe(listener: VoiceListener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    push(audio: PcmAudio) {
      parts.push(audio);
      for (const l of [...listeners]) l.part(audio);
    },
    end(error: unknown = null) {
      job.status = error ? 'failed' : 'done';
      for (const l of [...listeners]) l.end(error);
    },
    get listenerCount() { return listeners.size; },
  };
  return job;
}

let clock: FakeClock;
let ctx: FakeAudioContext;
let events: string[];
let details: { complete: boolean; heardSec: number; error: unknown }[];
const hooks = {
  started: () => { events.push('started'); },
  ended: (played: boolean, detail: { complete: boolean; heardSec: number; error: unknown }) => {
    events.push(`ended:${played}`);
    details.push(detail);
  },
};

beforeEach(() => {
  clock = new FakeClock();
  ctx = new FakeAudioContext(clock);
  events = [];
  details = [];
});

describe('PCM and AudioBuffer', () => {
  it('copies decoded PCM into an AudioBuffer of the same rate, length and channels', () => {
    const audio: PcmAudio = { sampleRate: 24_000, channels: [new Float32Array([0.1, 0.2, 0.3]), new Float32Array([-0.1, -0.2, -0.3])] };
    const buffer = toAudioBuffer(ctx, audio);
    expect(buffer).toMatchObject({ numberOfChannels: 2, sampleRate: 24_000, duration: 3 / 24_000 });
    expect(Array.from(buffer.getChannelData(0))).toEqual(Array.from(audio.channels[0] ?? []));
    expect(Array.from(buffer.getChannelData(1))).toEqual(Array.from(audio.channels[1] ?? []));
  });

  it('copies an AudioBuffer back to PCM without sharing its memory', () => {
    const buffer = new FakeAudioBuffer(1, 2, 48_000);
    buffer.getChannelData(0).set([0.5, -0.5]);
    const audio = fromAudioBuffer(buffer);
    expect(audio.sampleRate).toBe(48_000);
    expect(Array.from(audio.channels[0] ?? [])).toEqual([0.5, -0.5]);
    buffer.getChannelData(0)[0] = 0;
    expect(audio.channels[0]?.[0]).toBe(0.5);
  });
});

describe('playVoice', () => {
  it('plays a finished line: all parts scheduled back to back, then ended', () => {
    playVoice(ctx, manualJob([tone(100), tone(200)], 'done'), 1, clock, hooks);
    expect(events).toEqual(['started']);
    expect(ctx.sources.map((s) => s.startedAt)).toEqual([0.02, expect.closeTo(0.12)]);
    clock.advance(315);
    expect(events).toEqual(['started']);
    clock.advance(10);
    expect(events).toEqual(['started', 'ended:true']);
    expect(ctx.sources.every((s) => !s.connected)).toBe(true);
    expect(clock.timerCount).toBe(0);
  });

  it('keeps playing parts as they arrive and ends only when the stream is over', () => {
    const job = manualJob();
    playVoice(ctx, job, 1, clock, hooks);
    expect(events).toEqual([]);
    job.push(tone(100));
    expect(events).toEqual(['started']);
    clock.advance(500);
    // Everything played, but the stream is still open.
    expect(events).toEqual(['started']);
    job.push(tone(100));
    // After the underrun the next part starts as soon as it can, not in the past.
    expect(ctx.sources[1]?.startedAt).toBeCloseTo(0.52);
    job.end();
    clock.advance(125);
    expect(events).toEqual(['started', 'ended:true']);
    expect(job.listenerCount).toBe(0);
  });

  it('stretches a slower line as it arrives, back to back, and plays what was held back when the stream ends', () => {
    const job = manualJob();
    playVoice(ctx, job, 0.8, clock, hooks);
    // Shorter than one stretch frame: nothing can be played yet.
    job.push(tone(10));
    expect(ctx.sources).toHaveLength(0);
    expect(events).toEqual([]);
    job.push(tone(190));
    expect(events).toEqual(['started']);
    job.push(tone(300));
    job.end();

    expect(ctx.sources.every((s) => s.playbackRate.value === 1)).toBe(true);
    const seconds = ctx.sources.reduce((sum, s) => sum + (s.buffer?.duration ?? 0), 0);
    expect(seconds).toBeCloseTo(0.5 / 0.8, 3);
    for (let i = 1; i < ctx.sources.length; i++) {
      expect(ctx.sources[i]?.startedAt).toBeCloseTo(ctx.sources[i - 1]?.endsAt ?? -1, 6);
    }
    clock.advance(20 + 625 - 1);
    expect(events).toEqual(['started']);
    clock.advance(2);
    expect(events).toEqual(['started', 'ended:true']);
    expect(clock.timerCount).toBe(0);
  });

  it('a slower line whose stream stalls before the stretcher had enough audio gives up like any stalled line', () => {
    const job = manualJob();
    playVoice(ctx, job, 0.8, clock, hooks);
    job.push(tone(10));
    expect(ctx.sources).toHaveLength(0);
    clock.advance(2499);
    expect(events).toEqual([]);
    clock.advance(1);
    // Nothing was heard: the speaker hands the line to the browser voice.
    expect(events).toEqual(['ended:false']);
    expect(job.listenerCount).toBe(0);
    expect(clock.timerCount).toBe(0);
  });

  it('a slower line that is cut off plays nothing more, also not the held-back rest', () => {
    const job = manualJob();
    const playback = playVoice(ctx, job, 0.8, clock, hooks);
    job.push(tone(200));
    const scheduled = ctx.sources.length;
    playback.stop();
    job.push(tone(200));
    job.end();
    expect(ctx.sources).toHaveLength(scheduled);
    expect(ctx.playing).toHaveLength(0);
  });

  it('reports that nothing was played when the stream ends empty', () => {
    const job = manualJob();
    playVoice(ctx, job, 1, clock, hooks);
    job.end(new Error('down'));
    expect(events).toEqual(['ended:false']);
  });

  it('stop() silences every source at once, unsubscribes and reports nothing', () => {
    const job = manualJob([tone(100), tone(100)]);
    const playback = playVoice(ctx, job, 1, clock, hooks);
    clock.advance(50);
    playback.stop();
    playback.stop();
    expect(ctx.playing).toHaveLength(0);
    expect(ctx.sources.every((s) => s.stopped && !s.connected && s.onended === null)).toBe(true);
    expect(job.listenerCount).toBe(0);
    job.push(tone(100));
    job.end();
    clock.advance(10_000);
    expect(ctx.sources).toHaveLength(2);
    expect(events).toEqual(['started']);
    expect(clock.timerCount).toBe(0);
  });

  it('waits for the loudspeaker to catch up before it reports the end', () => {
    ctx.outputLatency = 0.2;
    playVoice(ctx, manualJob([tone(100)], 'done'), 1, clock, hooks);
    clock.advance(125);
    expect(events).toEqual(['started']);
    clock.advance(200);
    expect(events).toEqual(['started', 'ended:true']);
  });

  it('never waits longer than 300 ms for the loudspeaker, and stop() cancels the wait', () => {
    ctx.outputLatency = 5;
    playVoice(ctx, manualJob([tone(100)], 'done'), 1, clock, hooks);
    clock.advance(125 + 300);
    expect(events).toEqual(['started', 'ended:true']);

    events = [];
    const playback = playVoice(ctx, manualJob([tone(100)], 'done'), 1, clock, hooks);
    clock.advance(125);
    playback.stop();
    clock.advance(1000);
    expect(events).toEqual(['started']);
    expect(clock.timerCount).toBe(0);
  });

  it('skips a part the audio system refuses and plays the rest', () => {
    const job = manualJob([{ sampleRate: 24_000, channels: [] }, tone(100)], 'done');
    const createBuffer = ctx.createBuffer.bind(ctx);
    ctx.createBuffer = (channels, length, rate) => {
      if (channels === 0) throw new Error('NotSupportedError');
      return createBuffer(channels, length, rate);
    };
    const warn = console.warn;
    console.warn = () => {};
    try {
      playVoice(ctx, job, 1, clock, hooks);
    } finally {
      console.warn = warn;
    }
    expect(ctx.sources).toHaveLength(1);
    clock.advance(125);
    expect(events).toEqual(['started', 'ended:true']);
  });
});

describe('how much of the line was played', () => {
  it('a whole line is complete', () => {
    const job = manualJob([tone(300), tone(200)], 'done');
    playVoice(ctx, job, 1, clock, hooks);
    clock.advance(600);
    expect(events).toEqual(['started', 'ended:true']);
    expect(details[0]?.complete).toBe(true);
    expect(details[0]?.heardSec).toBeCloseTo(0.5);
  });

  it('a stream that fails midway reports the part that was played', () => {
    const job = manualJob();
    playVoice(ctx, job, 1, clock, hooks);
    job.push(tone(400));
    job.end(new Error('down'));
    clock.advance(500);
    expect(events).toEqual(['started', 'ended:true']);
    expect(details[0]).toMatchObject({ complete: false });
    expect(details[0]?.heardSec).toBeCloseTo(0.4);
  });

  it('a stream that goes silent midway is not complete either', () => {
    const job = manualJob();
    playVoice(ctx, job, 1, clock, hooks);
    job.push(tone(400));
    clock.advance(400 + 20 + 2500 + 10);
    expect(events).toEqual(['started', 'ended:true']);
    expect(details[0]?.complete).toBe(false);
  });
});
