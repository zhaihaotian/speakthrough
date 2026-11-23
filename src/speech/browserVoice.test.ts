import { beforeEach, describe, expect, it } from 'vitest';
import { pickVoice, speakWithBrowser } from './browserVoice';
import { FakeSynth, VOICES } from './testing/fakeAudio';
import { FakeClock } from './testing/fakeClock';

describe('pickVoice', () => {
  const { usLocal, usNetwork, gbLocal, gbNetwork, zhLocal } = VOICES;

  it('prefers an en-US voice that runs on this device', () => {
    expect(pickVoice([zhLocal, gbLocal, usNetwork, usLocal], true)).toBe(usLocal);
    expect(pickVoice([usLocal, usNetwork], false)).toBe(usLocal);
  });

  it('online, prefers en-US over other English', () => {
    expect(pickVoice([gbLocal, usNetwork], true)).toBe(usNetwork);
  });

  it('offline, prefers any English voice on this device over a network voice', () => {
    expect(pickVoice([usNetwork, gbLocal], false)).toBe(gbLocal);
    expect(pickVoice([usNetwork, gbNetwork], false)).toBe(usNetwork);
  });

  it('never picks a voice for another language', () => {
    expect(pickVoice([zhLocal], true)).toBeNull();
    expect(pickVoice([], true)).toBeNull();
    expect(pickVoice([zhLocal, gbNetwork], true)).toBe(gbNetwork);
  });

  it('prefers the default voice among equals', () => {
    const other = { name: 'Other US', lang: 'en-US', localService: true, default: true };
    expect(pickVoice([usLocal, other], true)).toBe(other);
  });
});

describe('speakWithBrowser', () => {
  let clock: FakeClock;
  let synth: FakeSynth;
  let events: string[];
  const hooks = {
    started: () => { events.push('started'); },
    ended: (spoke: boolean) => { events.push(`ended:${spoke}`); },
  };

  beforeEach(() => {
    clock = new FakeClock();
    synth = new FakeSynth(clock);
    events = [];
  });

  it('speaks the sentences one after another and reports start and end once', () => {
    speakWithBrowser(synth, 'One. Two.', 1, true, clock, hooks);
    clock.advance(5000);
    expect(synth.texts).toEqual(['One.', 'Two.']);
    expect(events).toEqual(['started', 'ended:true']);
    expect(clock.timerCount).toBe(0);
  });

  it('speaks with the default voice when the browser lists none', () => {
    synth.voices = [];
    speakWithBrowser(synth, 'Hello.', 1, true, clock, hooks);
    expect(synth.spoken[0]).toMatchObject({ voice: null, lang: 'en-US' });
  });

  it('clears a stale queue, then gives Chrome a moment before it queues the new line', () => {
    synth.speak({ text: 'old line', lang: 'en-US', rate: 1, voice: null, onstart: () => {}, onend: () => {}, onerror: () => {} });
    speakWithBrowser(synth, 'New line.', 1, true, clock, hooks);
    expect(synth.cancelCalls).toBe(1);
    // Chrome can drop an utterance queued right behind a cancel().
    clock.advance(79);
    expect(synth.texts).toEqual(['old line']);
    clock.advance(1);
    expect(synth.texts).toEqual(['old line', 'New line.']);
    clock.advance(5000);
    expect(events).toEqual(['started', 'ended:true']);
  });

  it('a line that follows a stopped one waits out the cancel too, and can itself be stopped while waiting', () => {
    speakWithBrowser(synth, 'First.', 1, true, clock, hooks).stop();
    const second = speakWithBrowser(synth, 'Second.', 1, true, clock, hooks);
    clock.advance(40);
    second.stop();
    const third = speakWithBrowser(synth, 'Third.', 1, true, clock, hooks);
    clock.advance(79);
    expect(synth.texts).toEqual(['First.']);
    clock.advance(1);
    expect(synth.texts).toEqual(['First.', 'Third.']);
    third.stop();
    expect(clock.timerCount).toBe(1); // only the fake's own "interrupted" report
  });

  it('stop() cancels the synth, speaks no further sentence and does not report an end', () => {
    const playback = speakWithBrowser(synth, 'One. Two. Three.', 1, true, clock, hooks);
    clock.advance(20);
    playback.stop();
    playback.stop();
    clock.advance(10_000);
    expect(synth.texts).toEqual(['One.']);
    expect(synth.cancelCalls).toBe(1);
    expect(events).toEqual(['started']);
    expect(clock.timerCount).toBe(0);
  });

  it('skips a sentence that fails and still speaks the rest', () => {
    const speak = synth.speak.bind(synth);
    synth.speak = (spec) => {
      synth.behaviour = spec.text === 'Fails.' ? 'error' : 'speak';
      speak(spec);
    };
    speakWithBrowser(synth, 'Fails. Works.', 1, true, clock, hooks);
    clock.advance(5000);
    expect(synth.texts).toEqual(['Fails.', 'Works.']);
    expect(events).toEqual(['started', 'ended:true']);
  });

  it('gives a slower rate more time before it takes an utterance as stuck', () => {
    synth.behaviour = 'silent';
    speakWithBrowser(synth, 'x'.repeat(100), 0.5, true, clock, hooks);
    clock.advance(4000 + 100 * 130 * 2 - 1);
    expect(events).toEqual([]);
    clock.advance(1);
    expect(events).toEqual(['ended:false']);
    expect(synth.cancelCalls).toBe(1);
  });
});
