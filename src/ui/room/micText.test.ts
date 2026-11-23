import { describe, expect, it } from 'vitest';
import { micPill, micStartLine, micSwitch, micSwitchToRemember } from './micText';
import type { MicPermission } from './micText';

describe('mic pill', () => {
  it('has the wording for every microphone state', () => {
    expect(micPill('listening', 'live', true).text).toBe('Listening');
    expect(micPill('speaking', 'live', true)).toMatchObject({ text: 'Interviewer speaking', cls: 'speaking' });
    expect(micPill('thinking', 'live', true).text).toBe('Thinking…');
    expect(micPill('zh', 'live', true)).toMatchObject({ text: 'Listening for Chinese', cls: 'zh' });
    expect(micPill('muted', 'live', true).text).toBe('Mic off');
    expect(micPill('off', 'idle', true).text).toBe('Mic off');
    expect(micPill('denied', 'live', true).text).toBe('Microphone blocked');
    expect(micPill('unsupported', 'live', true).text).toBe('No speech recognition: type instead');
  });

  it('has no hint while the microphone works, was turned off by the user, or cannot exist', () => {
    for (const mic of ['listening', 'zh', 'muted', 'unsupported'] as const) {
      for (const permission of ['granted', 'prompt', 'denied', 'unknown'] as const) {
        expect(micPill(mic, 'live', true, permission).hint, `${mic} ${permission}`).toBeNull();
      }
    }
    for (const mic of ['speaking', 'thinking'] as const) {
      expect(micPill(mic, 'live', true, 'granted').hint, mic).toBeNull();
      expect(micPill(mic, 'live', true, 'unknown').hint, mic).toBeNull();
    }
    expect(micPill('off', 'idle', true, 'prompt').hint).toBeNull();
    expect(micPill('off', 'finishing', true, 'prompt').hint).toBeNull();
  });

  it('says what to do while the permission question is open', () => {
    const waiting = micPill('off', 'live', true, 'prompt');
    expect(waiting).toMatchObject({
      cls: 'quiet', text: 'Mic not allowed yet', hint: 'Allow the microphone in the address bar, or type instead.',
    });
  });

  it('says it during the opening line too, when the interviewer is speaking over an unanswered question', () => {
    const speaking = micPill('speaking', 'live', true, 'prompt');
    expect(speaking.text).toBe('Interviewer speaking');
    expect(speaking.hint).toBe('Allow the microphone in the address bar, or type instead.');
    expect(micPill('thinking', 'live', true, 'prompt').hint).toBe(speaking.hint);
    expect(micPill('speaking', 'live', true, 'denied').hint).toBe(
      'Microphone blocked. Allow it in the address bar, or type instead.',
    );
  });

  it('says what to do after the question was closed without an answer', () => {
    const dismissed = micPill('denied', 'live', true, 'prompt');
    expect(dismissed.text).toBe('Mic not allowed yet');
    expect(dismissed.hint).toBe('Press 🎙 to be asked again, or type instead.');
  });

  it('says what to do when the microphone is blocked', () => {
    for (const mic of ['off', 'denied'] as const) {
      const blocked = micPill(mic, 'live', true, 'denied');
      expect(blocked.text, mic).toBe('Microphone blocked');
      expect(blocked.hint, mic).toBe('Allow it in the address bar, then press 🎙. Or type instead.');
    }
    // No Permissions API: the session's word is all there is.
    expect(micPill('denied', 'live', true, 'unknown')).toMatchObject({
      text: 'Microphone blocked', hint: 'Allow it in the address bar, then press 🎙. Or type instead.',
    });
  });

  it('does not claim a permission question it cannot see', () => {
    const unknown = micPill('off', 'live', true, 'unknown');
    expect(unknown.text).toBe('Mic off');
    expect(unknown.hint).toBe('If your browser asks, allow the microphone. Or type instead.');
  });

  it('points at the microphone button once the browser allows the microphone', () => {
    expect(micPill('off', 'live', true, 'granted').hint).toBe('Press 🎙 to turn it on, or type instead.');
    const fixed = micPill('denied', 'live', true, 'granted');
    expect(fixed.text).toBe('Mic off');
    expect(fixed.hint).toBe('The microphone is allowed now. Press 🎙 to turn it on.');
  });

  it('always offers typing when the microphone cannot be used', () => {
    const cases: [mic: 'off' | 'denied', permission: MicPermission][] = [
      ['off', 'prompt'], ['off', 'unknown'], ['off', 'granted'], ['off', 'denied'], ['denied', 'prompt'],
      ['denied', 'unknown'], ['denied', 'denied'],
    ];
    for (const [mic, permission] of cases) {
      expect(micPill(mic, 'live', false, permission).hint, `${mic} ${permission}`).toMatch(/type instead/i);
    }
  });

  it('keeps the hint for the live room: while getting ready there is nothing to press', () => {
    const preparing = micPill('off', 'preparing', true, 'prompt');
    expect(preparing.text).toBe('Mic not allowed yet');
    expect(preparing.hint).toBeNull();
    expect(micPill('speaking', 'preparing', true, 'prompt').hint).toBeNull();
  });

  it('describes the microphone on the getting-ready list', () => {
    expect(micStartLine('off', 'prompt')).toContain("choose Allow in your browser's question");
    expect(micStartLine('off', 'prompt')).toContain('you can type instead');
    expect(micStartLine('off', 'unknown')).toBe('Starting the microphone…');
    expect(micStartLine('off', 'granted')).toBe('Starting the microphone…');
    expect(micStartLine('off', 'denied')).toContain('Microphone blocked');
    expect(micStartLine('denied', 'unknown')).toContain('Microphone blocked');
    expect(micStartLine('unsupported', 'granted')).toContain('No speech recognition');
    expect(micStartLine('listening', 'granted')).toBe('Microphone is on');
  });

  it('says where speech is recognised only as the recogniser reports it', () => {
    expect(micPill('listening', 'live', true).title).toContain('on this device');
    expect(micPill('listening', 'live', false).title).not.toContain('on this device');
  });

  it('reads as ended once the interview is over', () => {
    expect(micPill('listening', 'finishing', true).text).toBe('Interview ended');
  });

  it('knows the position of the microphone switch only when the view says it', () => {
    expect(micSwitch('listening')).toBe(true);
    for (const mic of ['muted', 'off', 'denied', 'unsupported'] as const) expect(micSwitch(mic), mic).toBe(false);
    // The interviewer's turn says nothing about the switch...
    for (const mic of ['speaking', 'thinking', 'zh'] as const) {
      expect(micSwitch(mic, 'granted'), mic).toBeNull();
      expect(micSwitch(mic, 'unknown'), mic).toBeNull();
      // ...unless the browser has not allowed the microphone at all.
      expect(micSwitch(mic, 'prompt'), mic).toBe(false);
      expect(micSwitch(mic, 'denied'), mic).toBe(false);
    }
  });
});

describe('what the microphone switch remembers', () => {
  it('learns nothing before the interview is live', () => {
    for (const status of ['idle', 'preparing', 'finishing', 'ended'] as const) {
      expect(micSwitchToRemember(status, 'off', 'granted'), status).toBeNull();
      expect(micSwitchToRemember(status, 'listening', 'granted'), status).toBeNull();
    }
  });

  it('keeps the user\'s own choice and a missing recogniser whatever the permission says', () => {
    for (const permission of ['granted', 'prompt', 'denied', 'unknown'] as const) {
      expect(micSwitchToRemember('live', 'listening', permission), permission).toBe('on');
      expect(micSwitchToRemember('live', 'muted', permission), permission).toBe('off');
      expect(micSwitchToRemember('live', 'unsupported', permission), permission).toBe('unavailable');
    }
  });

  it('remembers a stopped microphone only when the browser allows it', () => {
    expect(micSwitchToRemember('live', 'off', 'granted')).toBe('off');
    expect(micSwitchToRemember('live', 'denied', 'granted')).toBe('off');
    // Not answered yet, refused, or not known: allowing it starts the microphone by itself.
    for (const permission of ['prompt', 'denied', 'unknown'] as const) {
      expect(micSwitchToRemember('live', 'off', permission), permission).toBeNull();
      expect(micSwitchToRemember('live', 'denied', permission), permission).toBeNull();
    }
  });

  it('learns nothing from the interviewer\'s turn', () => {
    for (const mic of ['speaking', 'thinking', 'zh'] as const) expect(micSwitchToRemember('live', mic, 'granted'), mic).toBeNull();
  });
});
