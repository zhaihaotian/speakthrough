import { describe, expect, it } from 'vitest';
import { EMPTY_METER } from '@/contracts';
import type { MeterSnapshot, RunCaseResult } from '@/contracts';
import {
  caseStatus, errorText, headphonesLine, meterText, mostlyChinese, offlineLine, privacyLine, runSeconds, runnerNote,
  splitInlineCode, taskRows, timeLevel, timerLabel, timerText, voiceNote, engineSwitchText, TASK_ORDER, zhStateText,
  percent,
} from './format';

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

  // Fix wave decision 1 (lead, setup-ui review minor 2): the room agrees with Setup.
  it('private mode: no cloud voice; hybrid mode: the cloud voice, which can quote the code', () => {
    const priv = privacyLine(false, true, 'private');
    expect(priv).not.toMatch(/sent to a cloud voice/);
    // Wave 4 decision 2: a voice on this device or text only, never "the browser's own voice"
    // (on Linux Chrome that is an online voice).
    expect(priv).toContain('only with a voice on this device');
    expect(privacyLine(false, false, 'private')).not.toMatch(/sent to a cloud voice/);
    expect(privacyLine(false, true, 'hybrid')).toMatch(/cloud voice to be read aloud, and they can quote your code/);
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

describe('mostlyChinese', () => {
  it('is true when at least half of the characters are Chinese, as the session decides', () => {
    expect(mostlyChinese('左边界只能往右移')).toBe(true);
    expect(mostlyChinese('滑动窗口 怎么说')).toBe(true);
    expect(mostlyChinese('how do you say 滑动窗口')).toBe(false);
    expect(mostlyChinese('should i return the substring or only the length')).toBe(false);
    expect(mostlyChinese('   ')).toBe(false);
    expect(mostlyChinese('')).toBe(false);
  });
});

describe('v0.3 copy', () => {
  it('A20 (room-ui part): one true sentence per switch reason', () => {
    const at = 1;
    expect(engineSwitchText({ at, from: 'cloud', to: 'device', reason: 'misses' }))
      .toBe('The cloud model is slow right now, so the interviewer runs on this device.');
    expect(engineSwitchText({ at, from: 'cloud', to: 'device', reason: 'quota' }))
      .toBe("The cloud model's free quota is used up for now, so the interviewer runs on this device.");
    expect(engineSwitchText({ at, from: 'cloud', to: 'device', reason: 'offline' }))
      .toBe("You're offline, so the interviewer runs on this device.");
    expect(engineSwitchText({ at, from: 'cloud', to: 'rules', reason: 'quota' }))
      .toBe("The cloud model's free quota is used up for now, so the interviewer uses its built-in replies.");
    expect(engineSwitchText({ at, from: 'device', to: 'cloud', reason: 'back' })).toBe('The interviewer is back on the cloud model.');
    // Private mode: the device is what missed, so the cloud is not blamed.
    expect(engineSwitchText({ at, from: 'device', to: 'rules', reason: 'misses' }))
      .toBe('The on-device model is slow right now, so the interviewer uses its built-in replies.');
  });

  it('lists the v0.3 tasks first in the meter table', () => {
    expect(TASK_ORDER.slice(0, 2)).toEqual(['hearTurn', 'interviewerTurn']);
    expect(TASK_ORDER).not.toContain('speak');
  });

  it('formats Chinese help readiness, clamping the percentage', () => {
    expect(zhStateText(undefined)).toEqual({ state: 'idle', text: null, title: null });
    expect(zhStateText({ state: 'downloading', fraction: 0.437 }).text).toBe('Chinese: downloading 44 %');
    expect(zhStateText({ state: 'downloading', fraction: 3 }).text).toBe('Chinese: downloading 100 %');
    expect(percent(Number.NaN)).toBe(0);
    expect(zhStateText({ state: 'unavailable', reason: '' }).title)
      .toBe('Chinese help is unavailable. You can type Chinese in the English coach box instead.');
  });

  it('hybrid privacy line says the conversation text and code go to the cloud, and the audio does not', () => {
    const line = privacyLine(false, true, 'hybrid');
    expect(line).toContain('sent to Gemini in the cloud');
    expect(line).toContain('Your voice stays on this device');
    expect(line).not.toMatch(/handled on this device|only after it passes/);
    expect(privacyLine(false, false, 'hybrid')).toContain("browser's online speech service");
    // Private mode keeps the on-device sentence; only its voice sentence differs (fix wave decision 1),
    // and, since wave 5 decision 7, its sentence about the follow-up.
    const voiceless = (t: string): string => t.replace(/ The interviewer[^.]*\.$/, '');
    const FOLLOW_UP = ' One sentence from that check can start the follow-up question.';
    expect(privacyLine(false, true, 'private')).toContain(FOLLOW_UP);
    expect(voiceless(privacyLine(false, true, 'private')).replace(FOLLOW_UP, '')).toBe(voiceless(privacyLine(false, true)));
  });
});
