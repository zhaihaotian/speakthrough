import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@/contracts';
import { loadSettings } from './settings';

describe('loadSettings', () => {
  it('keeps the chosen engine and the last problem', () => {
    expect(loadSettings({ speechEngine: 'whisper', lastProblemId: 'two-sum' })).toEqual({ speechEngine: 'whisper', lastProblemId: 'two-sum' });
    expect(loadSettings({ speechEngine: 'nano', lastProblemId: null }).speechEngine).toBe('nano');
  });

  it('drops every key an earlier version stored, so none is written back', () => {
    const old = {
      style: { format: 'practice' }, cloudModeAccepted: true, debug: true, voice: 'browser', voiceMuted: true,
      headphones: true, interviewMode: 'private', lastProblemId: 'two-sum',
    };
    expect(loadSettings(old)).toEqual({ speechEngine: null, lastProblemId: 'two-sum' });
  });

  it('ignores values of the wrong kind', () => {
    expect(loadSettings({ speechEngine: 'webspeech', lastProblemId: 42 })).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings({})).toEqual(DEFAULT_SETTINGS);
  });
});
