// Lead integration fix (fix wave, setup-ui request 1): a localOnly line (private mode) is read by a
// voice on this device when the browser has one, never by a network voice that sends the text out.

import { beforeEach, describe, expect, it } from 'vitest';
import { VOICES } from './testing/fakeAudio';
import { createSpeakerHarness } from './testing/speakerHarness';
import type { SpeakerHarness } from './testing/speakerHarness';

describe('browser voice for a localOnly line', () => {
  let h: SpeakerHarness;
  beforeEach(() => {
    h = createSpeakerHarness();
    h.synth.voices = [VOICES.usNetwork, VOICES.gbLocal];
  });

  it('picks the English voice on this device, although an en-US network voice exists', async () => {
    h.say('Local only.', { localOnly: true });
    await h.clock.advanceAsync(10);
    expect(h.synth.spoken.map((s) => s.voice)).toEqual([VOICES.gbLocal]);
  });

  it('a line that may use the network keeps the en-US voice choice', async () => {
    h.speaker.setVoice('browser');
    h.say('Any voice.');
    await h.clock.advanceAsync(10);
    expect(h.synth.spoken.map((s) => s.voice)).toEqual([VOICES.usNetwork]);
  });
});
