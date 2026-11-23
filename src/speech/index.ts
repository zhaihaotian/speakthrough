// Speech in and out: always-on on-device speech-to-text, the interviewer's voice, and the
// hold-key Chinese helper. These three factories are the whole public surface of this folder.

import type { CreateSpeaker, CreateSpeechInput, CreateZhHelp } from '@/contracts';
import { createSpeechInputWith } from './stt';
import { createSpeakerWith } from './tts';
import { createZhHelpWith } from './zhHelp';

export const createSpeechInput: CreateSpeechInput = () => createSpeechInputWith();

export const createSpeaker: CreateSpeaker = (deps) => createSpeakerWith(deps);

export const createZhHelp: CreateZhHelp = () => createZhHelpWith();
