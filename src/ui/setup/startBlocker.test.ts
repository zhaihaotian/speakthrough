import { describe, expect, it } from 'vitest';
import { startBlocker } from './startBlocker';
import type { StartGate } from './startBlocker';

const READY: StartGate = {
  nano: true, mic: true, python: true, connection: true, engine: 'whisper', engineReady: true, problem: 'picked',
};

describe('startBlocker', () => {
  it('is null only when every requirement, the chosen engine and a problem are ready', () => {
    expect(startBlocker(READY)).toBeNull();
    expect(startBlocker({ ...READY, engine: 'nano' })).toBeNull();
  });

  it('names each thing it waits for, in one sentence', () => {
    expect(startBlocker({ ...READY, nano: false })).toBe('Waiting for: Gemini Nano.');
    expect(startBlocker({ ...READY, mic: false, python: false })).toBe('Waiting for: the microphone and Python.');
    expect(startBlocker({
      nano: false, mic: false, python: false, connection: false, engine: null, engineReady: false, problem: 'none',
    })).toBe('Waiting for: Gemini Nano, the microphone, Python, the connection to Gemini, a speech engine and a problem.');
  });

  it('names the chosen engine when it does not answer yet', () => {
    expect(startBlocker({ ...READY, engineReady: false })).toBe('Waiting for: the Whisper server.');
    expect(startBlocker({ ...READY, engine: 'nano', engineReady: false })).toBe('Waiting for: Gemini Nano audio input.');
  });

  it('waits for the saved problems before starting a remembered one of the user’s own', () => {
    expect(startBlocker({ ...READY, problem: 'loading' })).toBe('Waiting for: your saved problems.');
  });
});
