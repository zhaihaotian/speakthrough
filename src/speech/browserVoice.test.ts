import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpeakerState, SpokenInfo } from '@/contracts';
import { createBrowserSpeaker, LANG, sentences, START_WAIT_MS, VOICE_NAME } from './browserVoice';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';
import { FakeSynth, fakeUtterance } from './testing/fakeSynth';

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

function setup() {
  const clock = new FakeClock();
  const synth = new FakeSynth();
  const speaker = createBrowserSpeaker({ ...clock, now: () => clock.now(), setTimeout: clock.setTimeout.bind(clock), clearTimeout: clock.clearTimeout.bind(clock), synth: () => synth, utterance: fakeUtterance });
  const states: SpeakerState[] = [];
  speaker.on('state', (state) => { states.push(state); });
  const results: SpokenInfo[] = [];
  const say = (text: string, rate?: number) => {
    void speaker.speak(text, rate === undefined ? {} : { rate }).then((info) => { results.push(info); });
  };
  return { clock, synth, speaker, states, results, say };
}

describe('sentences', () => {
  it('cuts a line at sentence ends and at line breaks, keeping closing quotes', () => {
    expect(sentences('Sounds good. What is the time complexity? Say "n squared."\nThen code it')).toEqual([
      'Sounds good.', 'What is the time complexity?', 'Say "n squared."', 'Then code it',
    ]);
  });

  it('keeps a line without an end mark whole', () => {
    expect(sentences('Go ahead and walk me through it')).toEqual(['Go ahead and walk me through it']);
  });
});

describe('browser speaker', () => {
  it('speaks a line sentence by sentence in US English with Chrome\'s own voice, then goes idle', async () => {
    const h = setup();
    h.say('Hi there. Let us start.');
    expect(h.speaker.state).toBe('loading');
    expect(h.synth.spoken.map((u) => u.text)).toEqual(['Hi there.', 'Let us start.']);
    for (const u of h.synth.spoken) {
      expect(u.lang).toBe(LANG);
      expect(u.voice?.name).toBe(VOICE_NAME);
      expect(u.rate).toBe(1);
    }
    h.synth.start();
    expect(h.speaker.state).toBe('speaking');
    h.synth.end();
    expect(h.speaker.state).toBe('speaking');
    h.synth.end();
    await flushMicrotasks();
    expect(h.results).toEqual([{ voice: 'browser', interrupted: false }]);
    expect(h.states).toEqual(['loading', 'speaking', 'idle']);
  });

  it('leaves the voice to the browser when Chrome\'s own voice is not listed', () => {
    const h = setup();
    h.synth.voices = [{ name: 'Albert', lang: 'en-US' }];
    h.say('Hello.');
    expect(h.synth.spoken[0]?.voice).toBeNull();
    expect(h.synth.spoken[0]?.lang).toBe(LANG);
  });

  it('speaks more slowly when asked, and keeps the rate in range', () => {
    const h = setup();
    h.say('Slowly.', 0.8);
    h.say('Too slow.', 0.1);
    h.say('Not a number.', Number.NaN);
    expect(h.synth.spoken.map((u) => u.rate)).toEqual([0.8, 0.5, 1]);
  });

  it('a new line cuts off the one playing, which reports interrupted, and nothing of it plays after', async () => {
    const h = setup();
    h.say('First line. With two sentences.');
    h.synth.start();
    h.say('Second.');
    await flushMicrotasks();
    expect(h.results).toEqual([{ voice: 'browser', interrupted: true }]);
    expect(h.synth.queue.map((u) => u.text)).toEqual(['Second.']);
    expect(h.states).toEqual(['loading', 'speaking', 'loading']);
    h.synth.speakAll();
    await flushMicrotasks();
    expect(h.results[1]).toEqual({ voice: 'browser', interrupted: false });
  });

  it('stop() cuts the line off; a line never started reports no voice', async () => {
    const h = setup();
    h.say('Never heard.');
    h.speaker.stop();
    await flushMicrotasks();
    expect(h.results).toEqual([{ voice: 'none', interrupted: true }]);
    expect(h.speaker.state).toBe('idle');
    expect(h.synth.cancels).toBe(1);
  });

  it('a speech error fails the line: the caller shows the failure, and the rest of the line is dropped', async () => {
    const h = setup();
    h.say('One. Two. Three.');
    h.synth.start();
    h.synth.end(true);
    h.synth.error('network');
    await flushMicrotasks();
    expect(h.results).toEqual([{ voice: 'browser', interrupted: false, failed: true }]);
    expect(h.synth.queue).toEqual([]);
    expect(h.speaker.state).toBe('idle');
  });

  it('a line cancelled from outside the speaker is a stop, not a failure', async () => {
    const h = setup();
    h.say('Hello.');
    h.synth.start();
    h.synth.error('interrupted');
    await flushMicrotasks();
    expect(h.results).toEqual([{ voice: 'browser', interrupted: true }]);
  });

  it('a sentence that does not start in time fails the line, the first and a later one alike', async () => {
    const h = setup();
    h.say('Stuck.');
    await h.clock.advanceAsync(START_WAIT_MS - 1);
    expect(h.results).toEqual([]);
    await h.clock.advanceAsync(1);
    expect(h.results).toEqual([{ voice: 'none', interrupted: false, failed: true }]);

    h.say('Fine. Then stuck.');
    h.synth.start();
    await h.clock.advanceAsync(START_WAIT_MS * 2);
    expect(h.results).toHaveLength(1);
    h.synth.end(true);
    await h.clock.advanceAsync(START_WAIT_MS);
    expect(h.results[1]).toEqual({ voice: 'browser', interrupted: false, failed: true });
    expect(h.synth.queue).toEqual([]);
  });

  it('an empty line says nothing; a browser without speech fails the line; neither throws', async () => {
    const h = setup();
    expect(await h.speaker.speak('   \n ')).toEqual({ voice: 'none', interrupted: false });
    const none = createBrowserSpeaker({ synth: () => null, utterance: fakeUtterance });
    expect(await none.speak('Hello.')).toEqual({ voice: 'none', interrupted: false, failed: true });
    const throwing = createBrowserSpeaker({ synth: () => { throw new Error('blocked'); }, utterance: fakeUtterance });
    expect(await throwing.speak('Hello.')).toEqual({ voice: 'none', interrupted: false, failed: true });
    expect(() => { throwing.unlock(); throwing.stop(); }).not.toThrow();
  });

  it('a listener that speaks the next line the moment the speaker goes idle gets both lines, in order', async () => {
    const h = setup();
    let chained = false;
    h.speaker.on('state', (state) => {
      if (state !== 'idle' || chained) return;
      chained = true;
      h.say('Second.');
    });
    h.say('First.');
    h.synth.speakAll();
    h.synth.speakAll();
    await flushMicrotasks();
    expect(h.synth.spoken.map((u) => u.text)).toEqual(['First.', 'Second.']);
    expect(h.results).toEqual([{ voice: 'browser', interrupted: false }, { voice: 'browser', interrupted: false }]);
  });

  it('unlock() asks the browser for its voices', () => {
    const h = setup();
    h.speaker.unlock();
    expect(h.synth.voiceLookups).toBe(1);
  });
});
