import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RESUME_WAIT_MS } from './tts';
import { pcm16Bytes, pcmChunk, wavFile } from './testing/audioFixtures';
import { FakeAudioBuffer } from './testing/fakeAudio';
import { flushMicrotasks } from './testing/fakeClock';
import { voiceDown } from './testing/fakeVoiceAi';
import { createSpeakerHarness } from './testing/speakerHarness';
import type { SpeakerHarness } from './testing/speakerHarness';
import { RETRY_AFTER_MS } from './voiceStore';

let h: SpeakerHarness;

const FAILED = { voice: 'none', interrupted: false, failed: true };

beforeEach(() => {
  h = createSpeakerHarness();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('speaker: the Gemini voice', () => {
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
  });

  it('waits for the first audio however long it takes: no other voice takes the line', async () => {
    h.voice.fallback = [{ afterMs: 4000, chunk: pcmChunk(200) }];
    const line = h.say('Any questions?');
    await h.clock.advanceAsync(3999);
    expect(h.speaker.state).toBe('loading');
    expect(h.ctx.sources).toHaveLength(0);
    await h.clock.advanceAsync(1);
    expect(h.speaker.state).toBe('speaking');
    await h.clock.advanceAsync(300);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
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
});

describe('speaker: a line the voice cannot speak', () => {
  it('asks once more after a failure before any audio, then the line fails', async () => {
    h.voice.fallback = [{ afterMs: 200, error: voiceDown() }];
    const line = h.say('Cloud is down.');
    await h.clock.advanceAsync(200);
    expect(h.voice.calls).toEqual(['Cloud is down.']);
    expect(line.result()).toBeNull();
    expect(h.speaker.state).toBe('loading');

    await h.clock.advanceAsync(RETRY_AFTER_MS);
    expect(h.voice.calls).toEqual(['Cloud is down.', 'Cloud is down.']);
    await h.clock.advanceAsync(200);
    expect(line.result()).toEqual(FAILED);
    expect(h.speaker.state).toBe('idle');
    expect(h.ctx.sources).toHaveLength(0);
    expect(h.clock.timerCount).toBe(0);
  });

  it('the retry that works plays the line as usual', async () => {
    h.voice.scripts.set('Busy at first.', [{ afterMs: 200, error: voiceDown() }]);
    const line = h.say('Busy at first.');
    await h.clock.advanceAsync(200);
    h.voice.scripts.delete('Busy at first.');
    await h.clock.advanceAsync(RETRY_AFTER_MS + 400);
    expect(h.speaker.state).toBe('speaking');
    await h.clock.advanceAsync(1000);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
    expect(h.voice.calls).toHaveLength(2);
  });

  it('a stream that ends without audio, or cannot even be opened, is retried once and fails', async () => {
    h.voice.fallback = [];
    const empty = h.say('Empty stream.');
    await h.clock.advanceAsync(RETRY_AFTER_MS);
    expect(empty.result()).toEqual(FAILED);
    expect(h.voice.calls).toEqual(['Empty stream.', 'Empty stream.']);

    h.voice.throwOnCall = voiceDown();
    const thrown = h.say('Throws on call.');
    await h.clock.advanceAsync(RETRY_AFTER_MS);
    expect(thrown.result()).toEqual(FAILED);
    expect(h.voice.calls.filter((t) => t === 'Throws on call.')).toHaveLength(2);
  });

  it('a stream that fails after its first audio plays what came and fails; the half line is not cached', async () => {
    h.voice.fallback = [{ afterMs: 400, chunk: pcmChunk(200) }, { afterMs: 50, error: voiceDown() }];
    const line = h.say('Here is the problem. Find the fewest coins that make the amount.');
    await h.clock.advanceAsync(630);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false, failed: true });
    // Not asked again: the candidate already heard the start of the line.
    expect(h.voice.calls).toHaveLength(1);

    h.say('Here is the problem. Find the fewest coins that make the amount.');
    await flushMicrotasks();
    expect(h.voice.calls).toHaveLength(2);
  });

  it('a stream that goes silent in the middle fails once the audio has run out', async () => {
    h.voice.fallback = [{ afterMs: 400, chunk: pcmChunk(200) }, { hang: true }];
    const line = h.say('Stalled in the middle of the line.');
    await h.clock.advanceAsync(3100);
    expect(line.result()).toBeNull();
    await h.clock.advanceAsync(50);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false, failed: true });
  });

  it('fails at once without Web Audio, without asking the cloud', async () => {
    h.speaker = h.another({ audioContext: () => null });
    expect(await h.speaker.speak('No web audio.')).toEqual(FAILED);
    expect(h.voice.calls).toHaveLength(0);
    expect(h.speaker.state).toBe('idle');
  });
});

describe('speaker: audio context', () => {
  it('creates the AudioContext lazily, on the first speak, and reuses it', async () => {
    expect(h.contextsCreated).toBe(0);
    h.say('One.');
    h.say('Two.');
    await flushMicrotasks();
    expect(h.contextsCreated).toBe(1);
  });

  it('unlock() creates the context and asks it to run at once, inside the click', () => {
    h.ctx.state = 'suspended';
    h.speaker.unlock();
    expect(h.contextsCreated).toBe(1);
    expect(h.ctx.resumeCalls).toBe(1);
    expect(h.ctx.state).toBe('running');
    h.speaker.unlock();
    expect(h.contextsCreated).toBe(1);
    expect(h.voice.calls).toEqual([]);
  });

  it('resumes a suspended context and plays through it', async () => {
    h.ctx.state = 'suspended';
    const line = h.say('Resume me.');
    await h.clock.advanceAsync(950);
    expect(h.ctx.resumeCalls).toBeGreaterThan(0);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('a context that refuses to run fails the line', async () => {
    h.ctx.state = 'suspended';
    h.ctx.resumeBehaviour = 'reject';
    const line = h.say('No gesture yet.');
    await h.clock.advanceAsync(400);
    expect(h.ctx.sources).toHaveLength(0);
    expect(line.result()).toEqual(FAILED);
  });

  it('a context that stays suspended fails the line once its audio has waited RESUME_WAIT_MS', async () => {
    h.ctx.state = 'suspended';
    h.ctx.resumeBehaviour = 'hang';
    const line = h.say('No gesture yet.');
    await h.clock.advanceAsync(400 + RESUME_WAIT_MS - 1);
    expect(line.result()).toBeNull();
    await h.clock.advanceAsync(1);
    expect(h.ctx.sources).toHaveLength(0);
    expect(line.result()).toEqual(FAILED);
    expect(h.clock.timerCount).toBe(0);
  });

  it('gives a slow audio device time to start: a cached line still plays', async () => {
    h.speaker.prefetch(['Welcome.']);
    await h.clock.advanceAsync(600);
    // The first line of the interview: its audio is ready, the context was only just created.
    h.ctx.state = 'suspended';
    h.ctx.resumeDelayMs = 600;
    const line = h.say('Welcome.');
    await h.clock.advanceAsync(599);
    expect(h.ctx.sources).toHaveLength(0);
    await h.clock.advanceAsync(1);
    expect(h.ctx.sources).toHaveLength(2);
    expect(h.speaker.state).toBe('speaking');
    await h.clock.advanceAsync(600);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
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
    expect(h.ctx.sources).toHaveLength(0);
  });
});
