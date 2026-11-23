// Shared helpers for the speech input tests.

import type { FinalUtterance, MicState, SpeechInput } from '@/contracts';
import { flushMicrotasks } from './fakeClock';
import { FakeRecognition } from './fakeRecognition';

export interface Heard {
  interims: string[];
  finals: FinalUtterance[];
  starts: number;
  states: MicState[];
}

/** Records everything the input emits. */
export function listen(speech: SpeechInput): Heard {
  const heard: Heard = { interims: [], finals: [], starts: 0, states: [] };
  speech.on('interim', (t) => { heard.interims.push(t); });
  speech.on('final', (u) => { heard.finals.push(u); });
  speech.on('speechStart', () => { heard.starts += 1; });
  speech.on('state', (s) => { heard.states.push(s); });
  return heard;
}

/** start() and the recogniser's `start` event: the input is listening afterwards. */
export async function startListening(speech: SpeechInput): Promise<FakeRecognition> {
  const started = speech.start();
  await flushMicrotasks();
  const rec = FakeRecognition.last;
  rec.fireStart();
  await started;
  return rec;
}
