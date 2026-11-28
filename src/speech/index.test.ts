import { describe, expect, it } from 'vitest';
import { CAPTURE_REASONS } from './capture/capture';
import { createSpeaker, createSpeechInput } from './index';

// The app builds these at page load, and other workstreams' tests may build them in plain Node:
// without any browser API they must construct, report honestly and never throw.
describe('speech factories without browser APIs', () => {
  it('speech input says plainly that there is no microphone, and its methods are safe', async () => {
    const speech = createSpeechInput();
    expect(speech.state).toBe('off');
    await speech.start();
    expect(speech.state).toBe('error');
    expect(speech.problem).toBe(CAPTURE_REASONS.noMediaDevices);
    speech.pause('tts');
    speech.resume('tts');
    expect(await speech.clip(0, 1000)).toBeNull();
    speech.stop();
    expect(speech.state).toBe('off');
    expect(speech.problem).toBeNull();
  });

  it('speaker without speech synthesis: nothing is said, the line ends as failed, and its methods are safe', async () => {
    const speaker = createSpeaker();
    expect(speaker.state).toBe('idle');
    expect(() => { speaker.unlock(); }).not.toThrow();
    expect(await speaker.speak('Hello.')).toMatchObject({ voice: 'none', interrupted: false, failed: true });
    speaker.stop();
    expect(speaker.state).toBe('idle');
  });
});
