import { describe, expect, it } from 'vitest';
import { EMPTY_METER } from '@/contracts';
import type { MeterSnapshot, RunCaseResult } from '@/contracts';
import {
  caseStatus, errorText, headphonesLine, meterText, micPill, micStartLine, micSwitch, offlineLine, privacyLine, runSeconds,
  runnerNote, splitInlineCode, taskRows, timeLevel, timerLabel, timerText, voiceNote,
} from './format';
import type { MicPermission } from './format';

describe('timer', () => {
  it('shows elapsed / total in mm:ss', () => {
    expect(timerText(0, 2700)).toBe('00:00 / 45:00');
    expect(timerText(160, 2700)).toBe('02:40 / 45:00');
    expect(timerText(2400, 2400)).toBe('40:00 / 40:00');
  });

  it('shows only the elapsed time in practice mode', () => {
    expect(timerText(65, null)).toBe('01:05');
    expect(timerLabel(65, null)).toBe('Elapsed 01:05, no time limit');
  });

  it('keeps counting past an hour and never goes negative', () => {
    expect(timerText(3725, null)).toBe('62:05');
    expect(timerText(-5, 2700)).toBe('00:00 / 45:00');
  });

  it('labels the timer for assistive tech', () => {
    expect(timerLabel(160, 2700)).toBe('Elapsed 02:40 of 45:00');
  });

  it('turns low in the last five minutes and over when the time is up', () => {
    expect(timeLevel(0, 2700)).toBe('normal');
    expect(timeLevel(2399, 2700)).toBe('normal');
    expect(timeLevel(2400, 2700)).toBe('low');
    expect(timeLevel(2700, 2700)).toBe('over');
    expect(timeLevel(99999, null)).toBe('normal');
  });
});

describe('Hybrid meter', () => {
  it('shows only counts when nothing has been timed yet', () => {
    const text = meterText(EMPTY_METER);
    expect(text).toMatchObject({ local: '⚡ 0 on-device', cloud: '☁ 0 cloud', localAvg: null, cloudAvg: null });
  });

  it('adds each side\'s average latency from the snapshot', () => {
    const meter: MeterSnapshot = { ...EMPTY_METER, onDevice: 15, cloud: 2, avgOnDeviceMs: 620, avgCloudMs: 3140 };
    const text = meterText(meter);
    expect(text).toMatchObject({ local: '⚡ 15 on-device', localAvg: '0.6s', cloud: '☁ 2 cloud', cloudAvg: '3.1s' });
    expect(text.label).toContain('15 on this device, average 0.6s');
    expect(text.label).toContain('2 in the cloud, average 3.1s');
  });

  it('leaves out the average of a side with no calls', () => {
    const text = meterText({ ...EMPTY_METER, onDevice: 3, avgOnDeviceMs: 480 });
    expect(text).toMatchObject({ local: '⚡ 3 on-device', localAvg: '0.5s', cloud: '☁ 0 cloud', cloudAvg: null });
    expect(text.label).toContain('0 in the cloud.');
  });

  it('counts the voice in a badge of its own, never as cloud inference', () => {
    const meter: MeterSnapshot = {
      ...EMPTY_METER, onDevice: 21, cloud: 2, voice: 9, avgOnDeviceMs: 900, avgCloudMs: 5500, avgVoiceMs: 800,
    };
    const text = meterText(meter);
    expect([text.local, text.cloud, text.voice]).toEqual(['⚡ 21 on-device', '☁ 2 cloud', '🔊 9 voice lines']);
    // The voice's own latency never stands in for the cloud's.
    expect(text.cloudAvg).toBe('5.5s');
    expect(text.label).toContain('2 in the cloud, average 5.5s');
    expect(text.label).toContain('9 lines read aloud by the cloud voice, counted separately');
    expect(meterText({ ...EMPTY_METER, voice: 1 }).voice).toBe('🔊 1 voice line');
    expect(meterText(EMPTY_METER).voice).toBe('🔊 0 voice lines');
  });

  it('explains what the voice count is, with numbers from the snapshot only', () => {
    const some = voiceNote({ ...EMPTY_METER, voice: 9, avgVoiceMs: 800 });
    expect(some).toContain('read 9 interviewer lines aloud, with the first sound after 0.8s on average');
    expect(some).toContain('not as cloud inference');
    expect(voiceNote({ ...EMPTY_METER, voice: 1 })).toContain('read 1 interviewer line aloud.');
    const none = voiceNote(EMPTY_METER);
    expect(none).toContain('No line has been read by the cloud voice so far');
    expect(none).toContain('not as cloud inference');
    expect(none).not.toMatch(/\d/);
  });

  it('keeps the voice out of the per-task inference table', () => {
    const rows = taskRows({
      ...EMPTY_METER,
      voice: 9,
      byTask: { speak: { onDevice: 0, cloud: 9, rule: 0 }, reviewCode: { onDevice: 0, cloud: 1, rule: 0 } },
    });
    expect(rows.map((r) => r.task)).toEqual(['reviewCode']);
  });

  it('lists per-task counts in a fixed order and skips empty rows', () => {
    const rows = taskRows({
      ...EMPTY_METER,
      byTask: {
        reviewCode: { onDevice: 0, cloud: 1, rule: 0 },
        classifyUtterance: { onDevice: 7, cloud: 0, rule: 2 },
        pickHint: { onDevice: 0, cloud: 0, rule: 0 },
      },
    });
    expect(rows.map((r) => r.task)).toEqual(['classifyUtterance', 'reviewCode']);
    expect(rows[0]).toMatchObject({ label: 'Understanding what you said', onDevice: 7, cloud: 0, rule: 2 });
  });
});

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

describe('run output', () => {
  const base: RunCaseResult = {
    input: '"abba"', output: '2', expected: '2', ok: true, stdout: '', error: null, ms: 3, custom: false,
  };

  it('formats each kind of case', () => {
    expect(caseStatus(base)).toEqual({ text: '→ 2 ✓', cls: 'ok' });
    expect(caseStatus({ ...base, output: '3', ok: false })).toEqual({ text: '→ 3 ✗ expected 2', cls: 'bad' });
    expect(caseStatus({ ...base, expected: null, ok: null, custom: true })).toEqual({ text: '→ 2', cls: '' });
    expect(caseStatus({ ...base, output: null, ok: false, error: 'TypeError' })).toEqual({ text: 'error ✗', cls: 'bad' });
    expect(caseStatus({ ...base, output: null, ok: false })).toEqual({ text: 'no result ✗', cls: 'bad' });
  });

  it('formats the timing', () => {
    expect(runSeconds(40)).toBe('0.04 s');
    expect(runSeconds(1234)).toBe('1.23 s');
  });

  it('says "Loading Python…" until the runner is ready', () => {
    expect(runnerNote('idle', false)).toBe('Loading Python…');
    expect(runnerNote('loading', false)).toBe('Loading Python…');
    expect(runnerNote('ready', false)).toBeNull();
    expect(runnerNote('ready', true)).toBe('Running…');
    // The silent hidden-test run keeps the runner busy; that is not a Run.
    expect(runnerNote('running', false)).toBeNull();
    expect(runnerNote('error', false)).toContain('could not start');
  });
});

describe('statement text', () => {
  it('turns backtick spans into code pieces', () => {
    expect(splitInlineCode('Given a string `s`, return `len(s)`.')).toEqual([
      { code: false, text: 'Given a string ' },
      { code: true, text: 's' },
      { code: false, text: ', return ' },
      { code: true, text: 'len(s)' },
      { code: false, text: '.' },
    ]);
  });

  it('leaves an unmatched backtick as plain text', () => {
    expect(splitInlineCode('a ` b')).toEqual([{ code: false, text: 'a ' }, { code: false, text: '` b' }]);
    expect(splitInlineCode('no code')).toEqual([{ code: false, text: 'no code' }]);
  });
});

describe('copy that depends on the mode', () => {
  it('never claims the words stay on the device in cloud mode', () => {
    const cloud = privacyLine(true, false);
    expect(cloud).toContain('sent to Gemini in the cloud');
    expect(cloud).not.toMatch(/stays? on this device|handled on this device/);
  });

  it('claims on-device speech only when the recogniser is local', () => {
    expect(privacyLine(false, true)).toContain('including speech recognition');
    const remote = privacyLine(false, false);
    expect(remote).toContain("browser's online speech service");
    expect(remote).not.toContain('including speech recognition');
  });

  it('names the two real uploads in on-device mode', () => {
    const line = privacyLine(false, true);
    expect(line).toContain('only after it passes every hidden test');
    expect(line).toContain('unless you approve it');
  });

  it('does not promise a single complexity check: every version that passes gets one', () => {
    expect(privacyLine(false, true)).not.toMatch(/\bone complexity check\b/);
  });

  it('says that the interviewer\'s lines may go to a cloud voice', () => {
    expect(privacyLine(false, true)).toContain("The interviewer's own lines may be sent to a cloud voice");
  });

  it('describes the microphone during the interviewer\'s turn as the headphones setting makes it', () => {
    expect(headphonesLine(true)).toContain('keeps listening while the interviewer speaks');
    expect(headphonesLine(true)).toContain('talk over it');
    expect(headphonesLine(false)).toContain('waits while the interviewer speaks');
    expect(headphonesLine(false)).toContain('answer once it has finished');
  });

  it('does not promise an on-device interviewer when offline in cloud mode', () => {
    expect(offlineLine(false)).toContain('continues on this device');
    expect(offlineLine(true)).not.toContain('continues on this device');
    expect(offlineLine(true)).toContain('built-in rules');
  });
});

describe('errorText', () => {
  it('fits into a sentence whatever was thrown', () => {
    expect(errorText(new Error('the microphone is in use.'))).toBe('the microphone is in use');
    expect(errorText(new Error('no audio device'))).toBe('no audio device');
    expect(errorText(new Error(''))).toBe('something went wrong');
    expect(errorText('a string')).toBe('something went wrong');
    expect(errorText(undefined)).toBe('something went wrong');
  });
});
