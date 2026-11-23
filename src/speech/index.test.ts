import { describe, expect, it } from 'vitest';
import type { AiClient } from '@/contracts';
import { createSpeaker, createSpeechInput, createZhHelp } from './index';

// The app builds these three at page load, and other workstreams' tests may build them in plain
// Node: without any browser API they must construct, report honestly and never throw.
describe('speech factories without browser APIs', () => {
  it('speech input reports unsupported and its methods are safe', async () => {
    const speech = createSpeechInput();
    expect(speech.state).toBe('unsupported');
    expect(speech.local).toBe(false);
    await speech.start();
    speech.setPhrases(['hash map']);
    speech.pause('tts');
    speech.resume('tts');
    speech.stop();
    expect(await speech.availability()).toEqual({ supported: false, onDevice: 'unavailable' });
    expect(await speech.install()).toBe(false);
    expect(speech.state).toBe('unsupported');
  });

  it('speaker resolves with voice none: the caption is all there is', async () => {
    const ai: AiClient = {
      run: () => Promise.reject(new Error('unused')),
      warmUp: () => Promise.resolve(),
      speakStream: () => { throw new Error('unused'); },
    };
    const speaker = createSpeaker({ ai, online: () => true });
    expect(speaker.state).toBe('idle');
    expect(await speaker.speak('Hello.')).toEqual({ voice: 'none', interrupted: false });
    expect(() => { speaker.prefetch(['Hello.', 'Go ahead.']); }).not.toThrow();
    speaker.stop();
    speaker.setMuted(true);
    speaker.setVoice('browser');
    speaker.prefetch(['Hello.']);
    expect(speaker.state).toBe('idle');
  });

  it('Chinese help reports unavailable and fails in plain English', async () => {
    const zh = createZhHelp();
    expect(zh.active).toBe(false);
    expect(await zh.availability()).toEqual({ speech: 'unavailable', translator: 'unavailable' });
    await expect(zh.begin(() => {})).rejects.toThrow(/Chinese help needs Chrome's on-device speech recognition/);
    expect(await zh.end()).toBeNull();
    await expect(zh.translate('你好')).rejects.toThrow(/Chinese help needs Chrome's on-device translator, which this browser does not have\./);
    await expect(zh.install()).rejects.toThrow(/Chinese help needs/);
    expect(await zh.isChinese('左边界只能往右移')).toBe(true);
    expect(await zh.isChinese('the left edge')).toBe(false);
  });
});
