import { describe, expect, it } from 'vitest';
import { EMPTY_METER } from '@/contracts';
import type { MeterSnapshot, RunCaseResult } from '@/contracts';
import {
  caseStatus, errorText, meterText, micIsOn, micPill, offlineLine, privacyLine, runSeconds, runnerNote, splitInlineCode,
  taskRows, timeLevel, timerLabel, timerText, wrapUpSignal,
} from './format';

const noDebug = { enabled: false, checklist: { hintsUsed: 0, stuckSec: 0 }, notes: null, lastJudge: null, lastMove: null };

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
    expect(text.local).toBe('⚡ 0 on-device');
    expect(text.cloud).toBe('☁ 0 cloud');
  });

  it('adds each side\'s average latency from the snapshot', () => {
    const meter: MeterSnapshot = { ...EMPTY_METER, onDevice: 15, cloud: 2, avgOnDeviceMs: 620, avgCloudMs: 3140 };
    const text = meterText(meter);
    expect(text.local).toBe('⚡ 15 on-device · avg 0.6s');
    expect(text.cloud).toBe('☁ 2 cloud · avg 3.1s');
    expect(text.label).toContain('15 on this device, average 0.6s');
    expect(text.label).toContain('2 in the cloud, average 3.1s');
  });

  it('leaves out the average of a side with no calls', () => {
    const text = meterText({ ...EMPTY_METER, onDevice: 3, avgOnDeviceMs: 480 });
    expect(text.local).toBe('⚡ 3 on-device · avg 0.5s');
    expect(text.cloud).toBe('☁ 0 cloud');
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

  it('says where speech is recognised only as the recogniser reports it', () => {
    expect(micPill('listening', 'live', true).title).toContain('on this device');
    expect(micPill('listening', 'live', false).title).not.toContain('on this device');
  });

  it('reads as ended once the interview is over', () => {
    expect(micPill('listening', 'finishing', true).text).toBe('Interview ended');
  });

  it('knows when the microphone is in use', () => {
    expect(micIsOn('listening')).toBe(true);
    expect(micIsOn('zh')).toBe(true);
    expect(micIsOn('muted')).toBe(false);
    expect(micIsOn('denied')).toBe(false);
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

describe('wrap-up signal', () => {
  it('is on once the interviewer has moved to the self-assessment or the status is past live', () => {
    expect(wrapUpSignal({ status: 'live', debug: noDebug })).toBe(false);
    expect(wrapUpSignal({ status: 'live', debug: { ...noDebug, lastMove: 'askComplexity' } })).toBe(false);
    expect(wrapUpSignal({ status: 'live', debug: { ...noDebug, lastMove: 'selfAssess' } })).toBe(true);
    expect(wrapUpSignal({ status: 'live', debug: { ...noDebug, lastMove: 'wrapUp' } })).toBe(true);
    expect(wrapUpSignal({ status: 'finishing', debug: noDebug })).toBe(true);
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
