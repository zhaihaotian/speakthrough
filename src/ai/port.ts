// The narrow port between the AI layer and the Firebase AI Logic SDK. Everything in src/ai except
// sdk.ts talks to a ModelPort, so routing, fallback and privacy rules are testable with a fake.

import type { InferenceModeName, SpeechChunk } from '@/contracts';
import type { JsonSchema } from './schema';

/** Where the SDK says a response was produced (`response.inferenceSource`). */
export type ModelSource = 'on_device' | 'cloud';

export interface GenerateRequest {
  /** Passed to the SDK unchanged. ONLY_ON_DEVICE must never produce a network request. */
  mode: InferenceModeName;
  system: string;
  prompt: string;
  /** JSON schema for structured output; null for free text. */
  schema: JsonSchema | null;
  /** Cloud model for this attempt; null when the mode is ONLY_ON_DEVICE. */
  cloudModel: string | null;
  timeoutMs: number;
  signal: AbortSignal;
}

export interface GenerateResult {
  text: string;
  source: ModelSource;
  /** The cloud model that answered, when source is 'cloud'. */
  model?: string;
}

export interface TtsRequest {
  text: string;
  model: string;
  voice: string;
  /** Time allowed until the stream opens; the caller watches for stalls between chunks. */
  timeoutMs: number;
  signal: AbortSignal;
}

/** A speech chunk plus where the SDK says it came from, for telemetry. */
export interface TtsChunk extends SpeechChunk {
  source: ModelSource;
}

export interface ModelPort {
  generate(req: GenerateRequest): Promise<GenerateResult>;
  ttsStream(req: TtsRequest): AsyncIterable<TtsChunk>;
  /** 'unsupported' when this browser has no LanguageModel API at all. */
  onDeviceAvailability(): Promise<AvailabilityStatus | 'unsupported'>;
  /** Starts (or joins) the model download. Must run inside a user gesture. Progress is 0–1. */
  downloadOnDevice(onProgress: (fraction: number) => void): Promise<void>;
}

export type ModelErrorKind =
  | 'timeout'      // our timer or the SDK's fetch timeout fired
  | 'aborted'      // the caller's AbortSignal fired
  | 'http'         // the cloud answered with a non-2xx status (see `status`)
  | 'network'      // the request never got an HTTP answer
  | 'device'       // the on-device model threw (cold start, session creation, quota)
  | 'unavailable'  // no backend to call: no LanguageModel API, no Firebase AI instance
  | 'blocked'      // the response was blocked or empty
  | 'bad_output'   // the model answered, but not with something the task can use
  | 'unknown';

export class ModelError extends Error {
  constructor(
    public readonly kind: ModelErrorKind,
    message: string,
    /** HTTP status for kind 'http'. */
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'ModelError';
  }
}

export function toModelError(err: unknown): ModelError {
  if (err instanceof ModelError) return err;
  return new ModelError('unknown', err instanceof Error ? err.message : String(err));
}

/**
 * Should the next cloud model be tried after this failure? Yes for rate limits, server errors,
 * timeouts, dropped connections and unusable output. No for other 4xx answers (the same request
 * would fail the same way on every model), for a cancelled call and when there is no backend.
 */
export function shouldTryNextModel(err: ModelError): boolean {
  if (err.kind === 'aborted' || err.kind === 'unavailable') return false;
  if (err.kind === 'http') return err.status === 429 || (err.status ?? 0) >= 500;
  return true;
}

/** Clock and one-shot timer, injectable so tests never sleep. */
export interface Timers {
  /** Milliseconds, monotonic. */
  now(): number;
  /** Returns a cancel function. */
  setTimer(fn: () => void, ms: number): () => void;
}

export const realTimers: Timers = {
  now: () => performance.now(),
  setTimer(fn, ms) {
    const handle = setTimeout(fn, ms);
    return () => clearTimeout(handle);
  },
};
