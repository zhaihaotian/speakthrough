import type { SpeechEngine } from '@/contracts';

/** The engine as the screens name it. */
export const ENGINE_NAME: Record<SpeechEngine, string> = {
  whisper: 'Whisper',
  nano: 'Gemini Nano',
};

/** One-line start of the local speech server, run in the Speakthrough folder. */
export const WHISPER_COMMAND = 'bash tools/speech-server/setup.sh';

/**
 * What the command needs, for a visitor of the hosted site who has only the page: the path is
 * relative to the repository, setup.sh stops when uv is missing, and the card accepts only a GPU.
 */
export const WHISPER_WHERE = 'Run it from the top folder of a copy of the Speakthrough repository. '
  + 'It needs uv (the Python package manager) and a GPU; the first run takes a few minutes to set up.';
