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

/** One local speech server object for the client and Setup's readiness, so both see the same state. */
function speechServer(): SpeechServer {
  localServer ??= createSpeechServer(browserSpeechServerEnv(), realTimers);
  return localServer;
}

export const createAiClient: CreateAiClient = (deps) =>
  createClient(deps, createSdkPort(deps.getAi), realTimers, browserDeviceModel(), speechServer());

export const createReadiness: CreateReadiness = (deps) =>
  createReadinessWith(deps, createSdkPort(deps.getAi), realTimers, browserDeviceModel(), speechServer());
