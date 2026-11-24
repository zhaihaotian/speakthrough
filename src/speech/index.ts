// Speech in and out: always-on on-device speech-to-text, the interviewer's voice, the hold-key
// Chinese helper and Setup's mic check. These factories are the whole public surface of this folder.

import type { CreateMicCheck, CreateSpeaker, CreateSpeechInput, CreateZhHelp } from '@/contracts';
import { createMicCheckWith } from './micCheck';
import { createSpeechInputWith } from './stt';
import { createSpeakerWith } from './tts';
import { createZhHelpWith } from './zhHelp';

export const createSpeechInput: CreateSpeechInput = () => createSpeechInputWith({ probeOnCreate: true });

export const createSpeaker: CreateSpeaker = (deps) => createSpeakerWith(deps);

export const createZhHelp: CreateZhHelp = () => createZhHelpWith();

/** v0.3 (P1): Setup's mic check, with its own short capture; hearing runs on the device only. */
export const createMicCheck: CreateMicCheck = (deps) => createMicCheckWith(deps);
