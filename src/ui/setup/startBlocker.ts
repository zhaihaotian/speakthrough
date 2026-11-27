import type { SpeechEngine } from '@/contracts';

export interface StartGate {
  nano: boolean;
  mic: boolean;
  python: boolean;
  connection: boolean;
  engine: SpeechEngine | null;
  /** The chosen engine answers. */
  engineReady: boolean;
  /** 'loading' = the remembered problem is one of the user's own and the archive has not answered yet. */
  problem: 'none' | 'loading' | 'picked';
}

function list(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Why Start is disabled, as one "Waiting for: …" sentence; null when everything is ready. */
export function startBlocker(gate: StartGate): string | null {
  const waiting: string[] = [];
  if (!gate.nano) waiting.push('Gemini Nano');
  if (!gate.mic) waiting.push('the microphone');
  if (!gate.python) waiting.push('Python');
  if (!gate.connection) waiting.push('the connection to Gemini');
  if (gate.engine === null) waiting.push('a speech engine');
  else if (!gate.engineReady) waiting.push(gate.engine === 'whisper' ? 'the Whisper server' : 'Gemini Nano audio input');
  if (gate.problem === 'none') waiting.push('a problem');
  if (gate.problem === 'loading') waiting.push('your saved problems');
  return waiting.length === 0 ? null : `Waiting for: ${list(waiting)}.`;
}
