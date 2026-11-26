// Public entry of the AI layer. src/app/services.ts builds the client and the readiness probe
// from here; nothing else constructs them.

import type { CreateAiClient, CreateReadiness } from '@/contracts';
import { createClient } from './client';
import { browserDeviceModel } from './deviceSession';
import { realTimers } from './port';
import { createReadinessWith } from './readiness';
import { createSdkPort } from './sdk';
import { browserSpeechServerEnv, createSpeechServer } from './speechServer';
import type { SpeechServer } from './speechServer';

let localServer: SpeechServer | null = null;

/**
 * Wave 12b: one cached state of the local speech server for the client and Setup's readiness, so
 * Setup's probe also refreshes what hearing uses. It asks LOCAL_SPEECH_SERVER only where
 * speechServerAllowed(location.hostname) is true.
 */
function speechServer(): SpeechServer {
  localServer ??= createSpeechServer(browserSpeechServerEnv(), realTimers);
  return localServer;
}

export const createAiClient: CreateAiClient = (deps) =>
  createClient(deps, createSdkPort(deps.getAi), realTimers, browserDeviceModel(), speechServer());

export const createReadiness: CreateReadiness = (deps) =>
  createReadinessWith(deps, createSdkPort(deps.getAi), realTimers, browserDeviceModel(), speechServer());

/**
 * Optional progress for long cloud tasks: pass `{ ...runOpts, onAttempt }` where RunOpts is
 * expected. Called before each cloud try with { task, attempt, model, reason }.
 */
export type { AiRunOpts } from './client';
export type { AttemptInfo } from './cloudChain';
