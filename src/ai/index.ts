// Public entry of the AI layer. src/app/services.ts builds the client and the readiness probe
// from here; nothing else constructs them.

import type { CreateAiClient, CreateReadiness } from '@/contracts';
import { createClient } from './client';
import { createReadinessWith } from './readiness';
import { createSdkPort } from './sdk';

export const createAiClient: CreateAiClient = (deps) => createClient(deps, createSdkPort(deps.getAi));

export const createReadiness: CreateReadiness = (deps) => createReadinessWith(deps, createSdkPort(deps.getAi));

/**
 * Optional progress for long cloud tasks: pass `{ ...runOpts, onAttempt }` where RunOpts is
 * expected. Called before each cloud try with { task, attempt, model, reason }.
 */
export type { AiRunOpts } from './client';
export type { AttemptInfo } from './cloudChain';
