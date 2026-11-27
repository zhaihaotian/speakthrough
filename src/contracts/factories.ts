// The factory each workstream must export, with the exact name and module path given here.
// src/app/services.ts wires them together; nothing else constructs these objects.

import type { AiClient, Readiness } from './ai';
import type { Backend, LocalArchive } from './backend';
import type { RoutingPolicy } from './config';
import type { Policy, PolicyInit } from './interview';
import type { Problem } from './problem';
import type { CodeRunner } from './runner';
import type { SessionDeps, SessionStore } from './session';
import type { MicCheck, Speaker, SpeechInput } from './speech';
import type { Meter } from './telemetry';

export interface AiDeps {
  /** Returns the firebase/ai `AI` instance. Called lazily, only when a model call is about to be made. */
  getAi: () => unknown;
  routing: () => RoutingPolicy;
  meter: Meter;
  online: () => boolean;
  /** Seconds since the interview started, for telemetry (0 outside an interview). */
  sessionClock: () => number;
}

/** src/ai/index.ts → export const createAiClient */
export type CreateAiClient = (deps: AiDeps) => AiClient;
/** src/ai/index.ts → export const createReadiness */
export type CreateReadiness = (deps: Pick<AiDeps, 'getAi' | 'routing' | 'online'>) => Readiness;

/** src/speech/index.ts → export const createSpeechInput */
export type CreateSpeechInput = () => SpeechInput;
/**
 * src/speech/index.ts → export const createSpeaker. When `meter` is given, the speaker records one
 * CallRecord { task: 'speak', source: 'cloud', ok: true, latencyMs: time to first audio (about 0 for
 * a cached line) } for every line it plays.
 */
export type CreateSpeaker = (deps: {
  ai: AiClient;
  online: () => boolean;
  meter?: Meter;
  /** Seconds since the interview started, for CallRecord.t. */
  sessionClock?: () => number;
}) => Speaker;
/**
 * src/speech/index.ts → export const createMicCheck. Uses its own short-lived capture (not the
 * interview's) and `ai.run('hearTurn', …)` on the speech engine chosen in Setup for the second line.
 */
export type CreateMicCheck = (deps: { ai: AiClient; vocabulary: string[] }) => MicCheck;

/** src/runner/index.ts → export const createRunner */
export type CreateRunner = () => CodeRunner;

/** src/session/lead/policy.ts → export function createLeadPolicy (the model-led interviewer) */
export type CreatePolicy = (init: PolicyInit) => Policy;
/** src/session/index.ts → export const createSession */
export type CreateSession = (deps: SessionDeps) => SessionStore;

/** src/telemetry/meter.ts → export const createMeter */
export type CreateMeter = () => Meter;

/** src/firebase/index.ts → export const createBackend */
export type CreateBackend = () => Backend;
/** src/storage/index.ts → export const createLocalArchive */
export type CreateLocalArchive = () => LocalArchive;

/** src/content/index.ts → export const PROBLEMS, getProblem */
export type GetProblem = (id: string) => Problem | undefined;
