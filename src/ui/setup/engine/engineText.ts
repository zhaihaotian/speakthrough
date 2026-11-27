import type { SpeechEngine } from '@/contracts';

/** The engine as the screens name it. */
export const ENGINE_NAME: Record<SpeechEngine, string> = {
  whisper: 'Whisper',
  nano: 'Gemini Nano',
};

/** One-line start of the local speech server, run in the Speakthrough folder. */
export const WHISPER_COMMAND = 'bash tools/speech-server/setup.sh';
