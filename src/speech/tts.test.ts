import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pcm16Bytes, pcmChunk, wavFile } from './testing/audioFixtures';
import { FakeAudioBuffer } from './testing/fakeAudio';
import { flushMicrotasks } from './testing/fakeClock';
import { voiceDown } from './testing/fakeVoiceAi';
import { createSpeakerHarness } from './testing/speakerHarness';
import type { SpeakerHarness } from './testing/speakerHarness';

let h: SpeakerHarness;

beforeEach(() => {
  h = createSpeakerHarness();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('speaker: cloud voice', () => {
  it('starts on the first chunk and schedules the next ones back to back', async () => {
    const line = h.say('Can you walk me through it?');
    expect(h.speaker.state).toBe('loading');
    expect(h.voice.calls).toEqual(['Can you walk me through it?']);

    await h.clock.advanceAsync(399);
    expect(h.ctx.sources).toHaveLength(0);
    await h.clock.advanceAsync(1);
    expect(h.ctx.sources).toHaveLength(1);
    expect(h.speaker.state).toBe('speaking');
    expect(h.ctx.sources[0]?.startedAt).toBeCloseTo(0.42);
    expect(h.ctx.sources[0]?.buffer?.sampleRate).toBe(24_000);
    expect(h.ctx.sources[0]?.connected).toBe(true);

    await h.clock.advanceAsync(100);
    expect(h.ctx.sources).toHaveLength(2);
    // Exactly where the first chunk ends: no gap, no overlap.
    expect(h.ctx.sources[1]?.startedAt).toBeCloseTo(0.62);

    await h.clock.advanceAsync(415);
    expect(line.result()).toBeNull();
    await h.clock.advanceAsync(10);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
    expect(h.speaker.state).toBe('idle');
    expect(h.states).toEqual(['loading', 'speaking', 'idle']);
    expect(h.synth.spoken).toHaveLength(0);
  });

  it('plays slower at the same pitch: the audio is stretched, never resampled', async () => {
    const line = h.say('Slowly now.', { rate: 0.8 });
    await h.clock.advanceAsync(400);
    // The voice still starts on the first chunk.
    expect(h.speaker.state).toBe('speaking');
    await h.clock.advanceAsync(100);
    // playbackRate would lower the voice by about four semitones at 0.8×.
    expect(h.ctx.sources.every((s) => s.playbackRate.value === 1)).toBe(true);
    // 500 ms of audio lasts 625 ms at 0.8×, back to back from 0.42 s.
    const seconds = h.ctx.sources.reduce((sum, s) => sum + (s.buffer?.duration ?? 0), 0);
    expect(seconds).toBeCloseTo(0.625, 3);
    const last = h.ctx.sources.at(-1);
    expect(last?.endsAt).toBeCloseTo(0.42 + 0.625, 3);
    await h.clock.advanceAsync(520);
    expect(line.result()).toBeNull();
    await h.clock.advanceAsync(30);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('plays a cached line slower in one seamless stretch', async () => {
    h.say('Again, slowly.');
    await h.clock.advanceAsync(1000);
    const before = h.ctx.sources.length;
    const line = h.say('Again, slowly.', { rate: 0.8 });
    await flushMicrotasks();
    const replay = h.ctx.sources.slice(before);
    expect(replay.every((s) => s.playbackRate.value === 1)).toBe(true);
    expect(replay.reduce((sum, s) => sum + (s.buffer?.duration ?? 0), 0)).toBeCloseTo(0.625, 3);
    await h.clock.advanceAsync(700);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('clamps a wild rate', async () => {
    h.say('Fast.', { rate: 40 });
    await h.clock.advanceAsync(500);
    // At most twice as fast: 500 ms of audio in 250 ms.
    const seconds = h.ctx.sources.reduce((sum, s) => sum + (s.buffer?.duration ?? 0), 0);
    expect(seconds).toBeCloseTo(0.25, 3);
  });

  it('plays a complete WAV answer', async () => {
    h.voice.fallback = [{ afterMs: 300, chunk: { data: wavFile(pcm16Bytes(new Array<number>(8000).fill(5)), { sampleRate: 16_000 }), mimeType: 'audio/wav' } }];
    const line = h.say('One file.');
    await h.clock.advanceAsync(300);
    expect(h.ctx.sources[0]?.buffer).toMatchObject({ sampleRate: 16_000, length: 8000 });
    await h.clock.advanceAsync(530);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('lets the browser decode a compressed answer', async () => {
    const mp3 = new Uint8Array([0xff, 0xfb, 0x90, 0x00]).buffer;
    h.ctx.decoded = new FakeAudioBuffer(1, 4800, 48_000);
    h.voice.fallback = [{ afterMs: 300, chunk: { data: mp3, mimeType: 'audio/mpeg' } }];
    const line = h.say('Compressed.');
    await h.clock.advanceAsync(300);
    expect(h.ctx.decodeCalls).toHaveLength(1);
    // The chunk itself is not handed over: decodeAudioData would detach it.
    expect(h.ctx.decodeCalls[0]).not.toBe(mp3);
    expect(h.ctx.sources[0]?.buffer).toMatchObject({ sampleRate: 48_000, length: 4800 });
    await h.clock.advanceAsync(130);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('when the stream fails midway, the browser voice finishes the line from the sentence that was cut; the half line is not cached', async () => {
    h.voice.fallback = [{ afterMs: 400, chunk: pcmChunk(200) }, { afterMs: 50, error: voiceDown() }];
    const line = h.say('Here is the problem. Find the fewest coins that make the amount.');
    await h.clock.advanceAsync(630);
    // 0.2 s of audio was heard: not even the first sentence. The browser voice takes it from there.
    expect(h.synth.texts[0]).toBe('Here is the problem.');
    await h.clock.advanceAsync(5000);
    expect(h.synth.texts).toEqual(['Here is the problem.', 'Find the fewest coins that make the amount.']);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });

    h.say('Here is the problem. Find the fewest coins that make the amount.');
    await flushMicrotasks();
    expect(h.voice.calls).toHaveLength(2);
  });

  it('when the stream fails after the first sentence was heard, only the rest is said by the browser voice', async () => {
    // 2.5 s of audio covers "Here is the problem." (20 characters at about 12 a second).
    h.voice.fallback = [{ afterMs: 400, chunk: pcmChunk(2500) }, { afterMs: 50, error: voiceDown() }];
    h.say('Here is the problem. Find the fewest coins that make the amount.');
    await h.clock.advanceAsync(3200);
    expect(h.synth.texts[0]).toBe('Find the fewest coins that make the amount.');
  });

  it('resolves even when Chrome never fires the ended events', async () => {
    h.ctx.fireEnded = false;
    const line = h.say('No events.');
    // 400 ms wait + 20 ms lead + 500 ms of audio + the safety margin.
    await h.clock.advanceAsync(1700);
    expect(line.result()).toBeNull();
    await h.clock.advanceAsync(50);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
    expect(h.speaker.state).toBe('idle');
  });

  it('when the stream goes silent in the middle, the browser voice takes over instead of cutting the line', async () => {
    h.voice.fallback = [{ afterMs: 400, chunk: pcmChunk(200) }, { hang: true }];
    const line = h.say('Stalled in the middle of the line.');
    await h.clock.advanceAsync(3100);
    expect(h.synth.texts).toEqual([]);
    await h.clock.advanceAsync(50);
    expect(h.synth.texts).toEqual(['Stalled in the middle of the line.']);
    await h.clock.advanceAsync(5000);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
  });
});

describe('speaker: cloud to browser fallback', () => {
  it('speaks the line with the browser voice when no cloud audio arrived within 1500 ms', async () => {
    h.voice.fallback = [{ afterMs: 1600, chunk: pcmChunk(200) }];
    const line = h.say('Any questions?');
    await h.clock.advanceAsync(1499);
    expect(h.synth.spoken).toHaveLength(0);
    expect(h.speaker.state).toBe('loading');

    await h.clock.advanceAsync(1);
    expect(h.synth.texts).toEqual(['Any questions?']);
    await h.clock.advanceAsync(10);
    expect(h.speaker.state).toBe('speaking');

    // The cloud audio turns up late: it must not play over the browser voice.
    await h.clock.advanceAsync(200);
    expect(h.ctx.sources).toHaveLength(0);

    await h.clock.advanceAsync(600);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });
    expect(h.states).toEqual(['loading', 'speaking', 'idle']);
  });

  it('uses the cloud voice when the first audio arrives just in time', async () => {
    h.voice.fallback = [{ afterMs: 1499, chunk: pcmChunk(100) }];
    const line = h.say('Just in time.');
    await h.clock.advanceAsync(1700);
    expect(h.synth.spoken).toHaveLength(0);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('keeps the late cloud audio, so the replay uses the cloud voice at once', async () => {
    h.voice.fallback = [{ afterMs: 1600, chunk: pcmChunk(200) }];
    h.say('Any questions?');
    await h.clock.advanceAsync(3000);
    expect(h.voice.calls).toHaveLength(1);

    const replay = h.say('Any questions?');
    await flushMicrotasks();
    expect(h.voice.calls).toHaveLength(1);
    expect(h.ctx.sources).toHaveLength(1);
    expect(h.speaker.state).toBe('speaking');
    await h.clock.advanceAsync(230);
    expect(replay.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('goes straight to the browser voice when offline, without calling the cloud', async () => {
    h.online = false;
    const line = h.say('We are offline.');
    expect(h.voice.calls).toHaveLength(0);
    expect(h.synth.texts).toEqual(['We are offline.']);
    await h.clock.advanceAsync(1000);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });
  });

  it('falls back at once when the stream fails before any audio', async () => {
    h.voice.fallback = [{ afterMs: 200, error: voiceDown() }];
    const line = h.say('Cloud is down.');
    await h.clock.advanceAsync(200);
    expect(h.synth.texts).toEqual(['Cloud is down.']);
    await h.clock.advanceAsync(1000);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });
  });

  it('falls back at once when the stream ends without audio or cannot even be opened', async () => {
    h.voice.fallback = [];
    h.say('Empty stream.');
    await flushMicrotasks();
    expect(h.synth.texts).toEqual(['Empty stream.']);

    h.voice.throwOnCall = voiceDown();
    h.say('Throws on call.');
    // The first line was cut off: the browser voice gets a moment to settle after the cancel.
    await h.clock.advanceAsync(80);
    expect(h.synth.texts).toEqual(['Empty stream.', 'Throws on call.']);
  });

  it('reports voice none when there is no voice at all', async () => {
    h.online = false;
    h.speaker = h.another({ audioContext: () => null, synth: () => null });
    expect(await h.speaker.speak('Captions only.')).toEqual({ voice: 'none', interrupted: false });
    expect(h.speaker.state).toBe('idle');
  });

  it('reports voice none when the browser voice cannot speak a single sentence', async () => {
    h.online = false;
    h.synth.behaviour = 'error';
    const line = h.say('First. Second.');
    await h.clock.advanceAsync(10);
    expect(h.synth.texts).toEqual(['First.', 'Second.']);
    expect(line.result()).toEqual({ voice: 'none', interrupted: false });
  });

  it('tolerates a speechSynthesis that throws', async () => {
    h.online = false;
    h.synth.behaviour = 'throw';
    expect(await h.speaker.speak('Broken synth.')).toEqual({ voice: 'none', interrupted: false });
  });
});


describe('speaker: audio context', () => {
  it('creates the AudioContext lazily, on the first speak, and reuses it', async () => {
    expect(h.contextsCreated).toBe(0);
    h.speaker.setMuted(false);
    h.speaker.setVoice('cloud');
    expect(h.contextsCreated).toBe(0);
    h.say('One.');
    h.say('Two.');
    await flushMicrotasks();
    expect(h.contextsCreated).toBe(1);
  });

  it('resumes a suspended context and plays through it', async () => {
    h.ctx.state = 'suspended';
    const line = h.say('Resume me.');
    await h.clock.advanceAsync(950);
    expect(h.ctx.resumeCalls).toBeGreaterThan(0);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('falls back to the browser voice at once when the context refuses to resume', async () => {
    h.ctx.state = 'suspended';
    h.ctx.resumeBehaviour = 'reject';
    const line = h.say('No gesture yet.');
    await h.clock.advanceAsync(400);
    expect(h.ctx.sources).toHaveLength(0);
    expect(h.synth.texts).toEqual(['No gesture yet.']);
    await h.clock.advanceAsync(1000);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });
  });

  it('falls back to the browser voice at the first-audio deadline when the context stays suspended', async () => {
    h.ctx.state = 'suspended';
    h.ctx.resumeBehaviour = 'hang';
    const line = h.say('No gesture yet.');
    await h.clock.advanceAsync(1499);
    expect(h.synth.spoken).toHaveLength(0);
    await h.clock.advanceAsync(1);
    expect(h.ctx.sources).toHaveLength(0);
    expect(h.synth.texts).toEqual(['No gesture yet.']);
    await h.clock.advanceAsync(1000);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });
  });

  it('still gives the context a moment when the audio arrives right at the deadline', async () => {
    h.voice.fallback = [{ afterMs: 1450, chunk: pcmChunk(100) }];
    h.ctx.state = 'suspended';
    // Running 200 ms after the audio is ready, which is 150 ms past the deadline.
    h.ctx.resumeDelayMs = 1650;
    const line = h.say('Late and slow.');
    await h.clock.advanceAsync(1450 + 250);
    expect(h.synth.spoken).toHaveLength(0);
    expect(h.ctx.sources).toHaveLength(1);
    await h.clock.advanceAsync(200);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('gives a slow audio device time to start: a cached line still plays with the cloud voice', async () => {
    h.speaker.prefetch(['Welcome.']);
    await h.clock.advanceAsync(600);
    // The first line of the interview: its audio is ready, the context was only just created.
    h.ctx.state = 'suspended';
    h.ctx.resumeDelayMs = 600;
    const line = h.say('Welcome.');
    await h.clock.advanceAsync(599);
    expect(h.synth.spoken).toHaveLength(0);
    await h.clock.advanceAsync(1);
    expect(h.ctx.sources).toHaveLength(2);
    expect(h.speaker.state).toBe('speaking');
    await h.clock.advanceAsync(600);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
    expect(h.synth.spoken).toHaveLength(0);
  });

  it('a context that stays suspended never holds a line past the first-audio deadline', async () => {
    h.speaker.prefetch(['Welcome.']);
    await h.clock.advanceAsync(600);
    h.ctx.state = 'suspended';
    h.ctx.resumeBehaviour = 'hang';
    const line = h.say('Welcome.');
    await h.clock.advanceAsync(1499);
    expect(h.synth.spoken).toHaveLength(0);
    await h.clock.advanceAsync(1);
    expect(h.synth.texts).toEqual(['Welcome.']);
    await h.clock.advanceAsync(1000);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });
  });

  it('a line stopped while it waits for the context leaves no timer and no voice behind', async () => {
    h.speaker.prefetch(['Welcome.']);
    await h.clock.advanceAsync(600);
    h.ctx.state = 'suspended';
    h.ctx.resumeBehaviour = 'hang';
    const line = h.say('Welcome.');
    await h.clock.advanceAsync(100);
    h.speaker.stop();
    await flushMicrotasks();
    expect(line.result()).toEqual({ voice: 'none', interrupted: true });
    expect(h.clock.timerCount).toBe(0);
    await h.clock.advanceAsync(5000);
    expect(h.synth.spoken).toHaveLength(0);
    expect(h.ctx.sources).toHaveLength(0);
  });

  it('uses the browser voice when there is no Web Audio', async () => {
    h.speaker = h.another({ audioContext: () => null, synth: () => h.synth });
    const line = h.say('No web audio.');
    expect(h.voice.calls).toHaveLength(0);
    await h.clock.advanceAsync(1000);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });
  });
});
