// The factory each workstream must export, with the exact name and module path given here.
// src/app/services.ts wires them together; nothing else constructs these objects.

import type { AiClient, Readiness } from './ai';
import type { Backend, LocalArchive } from './backend';
import type { RoutingPolicy } from './config';
import type { Policy, PolicyInit } from './interview';
import type { Problem } from './problem';
import type { CodeRunner } from './runner';
import type { SessionDeps, SessionStore } from './session';
import type { MicCheck, Speaker, SpeechInput, ZhHelp } from './speech';
import type { Meter } from './telemetry';

export interface AiDeps {
  /** Returns the firebase/ai `AI` instance. Called lazily, only when a model call is about to be made. */
  getAi: () => unknown;
  routing: () => RoutingPolicy;
  meter: Meter;
  online: () => boolean;
  /**
   * May tasks in PRIVATE_TASKS use the cloud? True only in cloud mode (no on-device model and the
   * user agreed on the Setup screen). When false, an on-device failure falls back to the task's rule.
   */
  cloudAllowedForPrivate: () => boolean;
  /**
   * v0.3: may HYBRID_TASKS (interviewerTurn) use the cloud engine? True when Settings.interviewMode
   * is 'hybrid'. Checked again on every call (a second lock behind RunOpts.engines). AUDIO_TASKS
   * never use the cloud whatever this says. Absent = false.
   */
  cloudBrainAllowed?: () => boolean;
  /**
   * v0.3: true lets the device leg of `interviewerTurn` run even when `routing.deviceBrain` is
   * false (the `?evals` page measures it). Absent = follow the routing.
   */
  deviceBrainAllowed?: () => boolean;
  /** Seconds since the interview started, for telemetry (0 outside an interview). */
  sessionClock: () => number;
}

/** src/ai/index.ts → export const createAiClient */
export type CreateAiClient = (deps: AiDeps) => AiClient;
/** src/ai/index.ts → export const createReadiness */
export type CreateReadiness = (deps: Pick<AiDeps, 'getAi' | 'routing' | 'online'>) => Readiness;
/** src/ai/fake.ts → export const createFakeAiClient: rule-only client for tests and `?fake=1` demos */
export type CreateFakeAiClient = (deps: Pick<AiDeps, 'meter' | 'sessionClock'>) => AiClient;

/** src/speech/index.ts → export const createSpeechInput */
export type CreateSpeechInput = () => SpeechInput;
/**
 * src/speech/index.ts → export const createSpeaker. When `meter` is given, the speaker records one
 * CallRecord { task: 'speak', source: 'cloud', ok: true, latencyMs: time to first audio (about 0 for
 * a cached line) } for every line it plays with the cloud voice, and nothing for the browser voice.
 */
export type CreateSpeaker = (deps: {
  ai: AiClient;
  online: () => boolean;
  meter?: Meter;
  /** Seconds since the interview started, for CallRecord.t. */
  sessionClock?: () => number;
}) => Speaker;
/** src/speech/index.ts → export const createZhHelp */
export type CreateZhHelp = () => ZhHelp;
/**
 * v0.3 (P1): src/speech/index.ts → export const createMicCheck. Uses its own short-lived capture
 * (not the interview's) and `ai.run('hearTurn', …, { engines: ['device'] })` for the second line.
 */
export type CreateMicCheck = (deps: { ai: AiClient; vocabulary: string[] }) => MicCheck;

/** src/runner/index.ts → export const createRunner */
export type CreateRunner = () => CodeRunner;

/** src/session/policy.ts → export const createPolicy */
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
