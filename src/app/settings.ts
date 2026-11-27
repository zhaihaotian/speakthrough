// Settings as this browser stored them. Kept apart from services.ts so it can be tested without Firebase.

import { DEFAULT_SETTINGS } from '@/contracts';
import type { Settings } from '@/contracts';

export const SETTINGS_KEY = 'speakthrough.settings.v1';

function readSaved(key: string): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(key);
    const value: unknown = raw ? JSON.parse(raw) : null;
    return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** Only the keys Settings has, with valid values: whatever an earlier version stored besides them is dropped. */
export function loadSettings(saved: Record<string, unknown> = readSaved(SETTINGS_KEY)): Settings {
  const engine = saved.speechEngine;
  const problem = saved.lastProblemId;
  return {
    ...DEFAULT_SETTINGS,
    speechEngine: engine === 'whisper' || engine === 'nano' ? engine : null,
    lastProblemId: typeof problem === 'string' ? problem : null,
  };
}
