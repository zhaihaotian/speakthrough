// Shared setup for the speaker tests: a speaker wired to a fake cloud voice, fake Web Audio and a
// fake speechSynthesis, all on one FakeClock.

import { EMPTY_METER } from '@/contracts';
import type { CallRecord, Meter, SpeakOpts, Speaker, SpeakerState, SpokenInfo } from '@/contracts';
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

/** A meter that keeps what it is given. `onRecord` runs inside record(), like a real subscriber. */
export interface RecordingMeter extends Meter {
  records: CallRecord[];
  onRecord: ((call: CallRecord) => void) | null;
}

export function createRecordingMeter(): RecordingMeter {
  const meter: RecordingMeter = {
    records: [],
    onRecord: null,
    record(call) {
      meter.records.push(call);
      meter.onRecord?.(call);
    },
    privacy: () => {},
    snapshot: () => EMPTY_METER,
    privacyLog: () => [],
    subscribe: () => () => {},
    reset: () => { meter.records = []; },
  };
  return meter;
}

type SpeakerDeps = Parameters<typeof createSpeakerWith>[0];

export interface SpeakerHarness {
  clock: FakeClock;
  voice: FakeVoiceAi;
  ctx: FakeAudioContext;
  synth: FakeSynth;
  speaker: Speaker;
  /** What the speaker recorded for the Hybrid meter. */
  meter: RecordingMeter;
  /** What the session clock says (seconds since the interview started). */
  sessionT: number;
  /** Every state change, in order. */
  states: SpeakerState[];
  online: boolean;
  /** How many AudioContexts the speaker has asked for. */
  contextsCreated: number;
  /** speak() with the result captured, so a test can check that it has (not) resolved yet. */
  say(text: string, opts?: SpeakOpts): { result: () => SpokenInfo | null };
  /**
   * A second speaker on the same clock, cloud voice and meter, with parts of the environment (and
   * of its deps) replaced.
   */
  another(overrides: Partial<TtsEnv>, deps?: Partial<SpeakerDeps>): Speaker;
}

export function createSpeakerHarness(): SpeakerHarness {
  const clock = new FakeClock();
  const voice = createFakeVoiceAi(clock, TWO_CHUNKS);
  const ctx = new FakeAudioContext(clock);
  const synth = new FakeSynth(clock);
  const timers = { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout };

  const h: SpeakerHarness = {
    clock, voice, ctx, synth,
    meter: createRecordingMeter(),
    sessionT: 0,
    states: [],
    online: true,
    contextsCreated: 0,
    speaker: undefined as unknown as Speaker,
    say(text, opts) {
      let info: SpokenInfo | null = null;
      void h.speaker.speak(text, opts).then((value) => { info = value; });
      return { result: () => info };
    },
    another: (overrides, deps = {}) => createSpeakerWith(
      { ai: voice.ai, online: () => h.online, meter: h.meter, sessionClock: () => h.sessionT, ...deps },
      { ...timers, ...overrides },
    ),
  };
  h.speaker = h.another({
    audioContext: () => { h.contextsCreated += 1; return ctx; },
    synth: () => synth,
  });
  h.speaker.on('state', (state) => { h.states.push(state); });
  return h;
}
