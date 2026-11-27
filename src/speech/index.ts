// Speech in and out: the interview's microphone, the interviewer's voice and Setup's mic test.
// These factories are the whole public surface of this folder.

import type { CreateMicCheck, CreateSpeaker, CreateSpeechInput } from '@/contracts';
import { createMicCheckWith } from './micCheck';
import { createMicInputWith } from './micInput';
import { createSpeakerWith } from './tts';

export const createSpeechInput: CreateSpeechInput = () => createMicInputWith();

export const createSpeaker: CreateSpeaker = (deps) => createSpeakerWith(deps);

/** Setup's mic test, with its own short capture, heard by the engine the user chose. */
export const createMicCheck: CreateMicCheck = (deps) => createMicCheckWith(deps);
