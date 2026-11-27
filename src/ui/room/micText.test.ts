import { describe, expect, it } from 'vitest';
import { micPill } from './micText';

describe('mic pill', () => {
  it('has the wording for every working state', () => {
    expect(micPill('listening', 'live')).toMatchObject({ text: 'Listening', cls: 'listening', hint: null });
    expect(micPill('speaking', 'live')).toMatchObject({ text: 'Interviewer speaking', cls: 'speaking' });
    expect(micPill('speaking', 'live').title).toBe('The microphone waits while the interviewer speaks.');
    expect(micPill('thinking', 'live').text).toBe('Thinking…');
    expect(micPill('zh', 'live')).toMatchObject({ text: 'Listening for Chinese', cls: 'zh' });
  });

  it('reads "listening…" while a turn is open, whatever the interviewer was doing', () => {
    for (const mic of ['listening', 'speaking', 'thinking'] as const) {
      expect(micPill(mic, 'live', 'granted', true).text, mic).toBe('listening…');
    }
    expect(micPill('zh', 'live', 'granted', true).text).toBe('Listening for Chinese');
  });

  it('a blocked microphone is a plain error with what to do, and never "type instead"', () => {
    for (const mic of ['off', 'denied'] as const) {
      const blocked = micPill(mic, 'live', 'denied');
      expect(blocked.text, mic).toBe('Microphone blocked');
      expect(blocked.hint, mic).toBe('Allow the microphone from the icon at the left of the address bar.');
    }
    expect(micPill('denied', 'live', null).text).toBe('Microphone blocked');
    expect(micPill('speaking', 'live', 'denied').hint).toBe('Microphone blocked. Allow the microphone from the icon at the left of the address bar.');
    for (const mic of ['off', 'denied', 'speaking', 'thinking', 'listening'] as const) {
      for (const permission of ['granted', 'prompt', 'denied', 'unknown', null] as const) {
        const pill = micPill(mic, 'live', permission);
        expect(`${pill.text} ${pill.title} ${pill.hint ?? ''}`).not.toMatch(/type|🎙|on this device|speech service/i);
      }
    }
  });

  it('a microphone that stopped while allowed says so', () => {
    expect(micPill('off', 'live', 'granted')).toMatchObject({
      text: 'Microphone off', hint: 'Check that the microphone is connected and not used by another app.',
    });
  });

  it('has no hint while the microphone works', () => {
    for (const mic of ['listening', 'zh', 'speaking', 'thinking'] as const) {
      expect(micPill(mic, 'live', 'granted').hint, mic).toBeNull();
    }
  });

  it('reads as starting before the interview is live, and as ended after it', () => {
    expect(micPill('off', 'preparing', 'denied')).toMatchObject({ text: 'Starting…', hint: null });
    expect(micPill('off', 'finishing', 'denied')).toMatchObject({ text: 'Interview ended', hint: null });
    expect(micPill('off', 'ended').text).toBe('Interview ended');
  });
});
