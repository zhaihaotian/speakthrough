// Speech in and out: always-on on-device speech-to-text, the interviewer's voice, and the
// hold-key Chinese helper. These three factories are the whole public surface of this folder.

import type { CreateMicCheck, CreateSpeaker, CreateSpeechInput, CreateZhHelp } from '@/contracts';
import { createSpeechInputWith } from './stt';
import { createSpeakerWith } from './tts';
import { createZhHelpWith } from './zhHelp';

export const createSpeechInput: CreateSpeechInput = () => createSpeechInputWith();

export const createSpeaker: CreateSpeaker = (deps) => createSpeakerWith(deps);

export const createZhHelp: CreateZhHelp = () => createZhHelpWith();

// ITER2-STUB(speech): the Setup mic check (P1, docs/briefs/iter2/speech.md).
export const createMicCheck: CreateMicCheck = () => ({
  start: () => Promise.reject(new Error('The mic check is not built yet.')),
  stop: () => Promise.resolve({ draft: '', heard: null, lang: null, problem: 'The mic check is not built yet.' }),
  onDraft: () => () => {},
  dispose: () => {},
});
