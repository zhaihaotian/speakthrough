// Firebase plumbing and local storage contracts.

import type { RoutingPolicy } from './config';
import type { Problem } from './problem';
import type { SessionSummary } from './report';
import type { SessionRecord } from './session';

export interface BackendUser {
  uid: string;
  anonymous: boolean;
  name: string | null;
}

export interface Backend {
  /** Firebase app + App Check (debug token in dev, reCAPTCHA Enterprise when hosted). Idempotent. */
  init(): void;
  /** The firebase/ai `AI` instance (GoogleAIBackend, limited-use App Check tokens). */
  ai(): unknown;
  /** Bundled defaults merged with the validated Remote Config value. Synchronous, always valid. */
  routing(): RoutingPolicy;
  /** Fetches and activates Remote Config. Never rejects; keeps the current policy on failure. */
  refreshRouting(): Promise<void>;
  onRouting(cb: (policy: RoutingPolicy) => void): () => void;

  user(): BackendUser | null;
  onUser(cb: (user: BackendUser | null) => void): () => void;
  /** Anonymous sign-in. Never rejects; offline simply leaves user() null. */
  signInAnonymously(): Promise<void>;
  signInWithGoogle(): Promise<void>;
  signOut(): Promise<void>;

  /** Scores and metadata only. No transcript, no code. Never rejects (queues offline). */
  saveSummary(summary: SessionSummary): Promise<void>;
  listSummaries(): Promise<SessionSummary[]>;
  /** Removes one synced summary. Never rejects; does nothing without a user. */
  deleteSummary(id: string): Promise<void>;

  /**
   * True when Firebase can be reached and App Check can issue a token. Makes no model request, so
   * it costs no model quota. Never rejects.
   */
  cloudReachable(): Promise<boolean>;
}

/** IndexedDB on this device: full session records and the user's own pasted problems. */
export interface LocalArchive {
  saveSession(record: SessionRecord): Promise<void>;
  getSession(id: string): Promise<SessionRecord | undefined>;
  /** Newest first. */
  listSessions(): Promise<SessionRecord[]>;
  deleteSession(id: string): Promise<void>;
  saveProblem(problem: Problem): Promise<void>;
  listProblems(): Promise<Problem[]>;
  deleteProblem(id: string): Promise<void>;
}
