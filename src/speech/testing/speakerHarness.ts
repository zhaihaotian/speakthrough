// Shared setup for the speaker tests: a speaker wired to a fake cloud voice, fake Web Audio and a
// fake speechSynthesis, all on one FakeClock.

import type { SpeakOpts, Speaker, SpeakerState, SpokenInfo } from '@/contracts';
import { createSpeakerWith } from '../tts';
import type { TtsEnv } from '../tts';
import { pcmChunk } from './audioFixtures';
import { FakeAudioContext, FakeSynth } from './fakeAudio';
import { FakeClock } from './fakeClock';
import { createFakeVoiceAi } from './fakeVoiceAi';
import type { FakeVoiceAi, VoiceStep } from './fakeVoiceAi';

/** A cloud voice that answers with two chunks: 200 ms of audio at 400 ms, 300 ms more at 500 ms. */
export const TWO_CHUNKS: VoiceStep[] = [
  { afterMs: 400, chunk: pcmChunk(200) },
  { afterMs: 100, chunk: pcmChunk(300) },
];

export interface SpeakerHarness {
  clock: FakeClock;
  voice: FakeVoiceAi;
  ctx: FakeAudioContext;
  synth: FakeSynth;
  speaker: Speaker;
  /** Every state change, in order. */
  states: SpeakerState[];
  online: boolean;
  /** How many AudioContexts the speaker has asked for. */
  contextsCreated: number;
  /** speak() with the result captured, so a test can check that it has (not) resolved yet. */
  say(text: string, opts?: SpeakOpts): { result: () => SpokenInfo | null };
  /** A second speaker on the same clock and cloud voice, with parts of the environment replaced. */
  another(overrides: Partial<TtsEnv>): Speaker;
}

export function createSpeakerHarness(): SpeakerHarness {
  const clock = new FakeClock();
  const voice = createFakeVoiceAi(clock, TWO_CHUNKS);
  const ctx = new FakeAudioContext(clock);
  const synth = new FakeSynth(clock);
  const timers = { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout };

  const h: SpeakerHarness = {
    clock, voice, ctx, synth,
    states: [],
    online: true,
    contextsCreated: 0,
    speaker: undefined as unknown as Speaker,
    say(text, opts) {
      let info: SpokenInfo | null = null;
      void h.speaker.speak(text, opts).then((value) => { info = value; });
      return { result: () => info };
    },
    another: (overrides) => createSpeakerWith({ ai: voice.ai, online: () => h.online }, { ...timers, ...overrides }),
  };
  h.speaker = h.another({
    audioContext: () => { h.contextsCreated += 1; return ctx; },
    synth: () => synth,
  });
  h.speaker.on('state', (state) => { h.states.push(state); });
  return h;
}
