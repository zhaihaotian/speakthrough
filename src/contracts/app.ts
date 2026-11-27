// App-level contract: the service bundle every screen receives, and the props of each screen.
// src/app (lead-owned) builds the Services object and switches between screens.

import type { AiClient, OnDeviceState, Readiness, SpeechEngine } from './ai';
import type { Backend, LocalArchive } from './backend';
import type { Problem } from './problem';
import type { Report } from './report';
import type { CodeRunner } from './runner';
import type { SessionStore, TranscriptLine } from './session';
import type { MicCheck, Speaker } from './speech';
import type { Meter } from './telemetry';

/**
 * What Setup remembers between visits. Keys stored by an earlier version that are not listed here
 * are dropped when the settings load, so they are never written back.
 */
export interface Settings {
  /** The speech engine chosen in Setup; null until the user has picked one. */
  speechEngine: SpeechEngine | null;
  lastProblemId: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  speechEngine: null,
  lastProblemId: null,
};

export interface Services {
  backend: Backend;
  archive: LocalArchive;
  meter: Meter;
  ai: AiClient;
  readiness: Readiness;
  speaker: Speaker;
  runner: CodeRunner;
  /** Built-in bank; pasted and generated problems live in archive.listProblems(). */
  problems: readonly Problem[];

  online(): boolean;
  onOnline(cb: (online: boolean) => void): () => void;

  settings(): Settings;
  updateSettings(patch: Partial<Settings>): void;
  onSettings(cb: (settings: Settings) => void): () => void;

  /** Last known on-device model state (probed at startup; refresh after a download). */
  onDevice(): OnDeviceState;
  refreshOnDevice(): Promise<OnDeviceState>;
  /** Fires whenever the known on-device state changes (the start-up probe, a refresh). */
  onOnDevice(cb: (state: OnDeviceState) => void): () => void;

  /** Setup's one-sentence test of the chosen engine. A new one per test; dispose() it when done. */
  createMicCheck(): MicCheck;

  /**
   * Creates the session for the room: the fixed 45-minute format, Run allowed, and `engine` hearing
   * everything said in it. The caller then calls session.actions.start() inside the Start click.
   */
  createSession(problem: Problem, engine: SpeechEngine, opts?: { debug?: boolean }): SessionStore;
}

/** src/ui/setup/index.tsx → export function SetupScreen */
export interface SetupScreenProps {
  /**
   * Called inside the Start click, which the session's start() needs (microphone, voice). Resolves
   * once the interview is live; rejects with the reason it could not start.
   */
  onStart(problem: Problem, engine: SpeechEngine): Promise<void>;
  onHistory(): void;
}

/** src/ui/room/index.tsx → export function RoomScreen. Shown while the interview is live. */
export interface RoomScreenProps {
  session: SessionStore;
  /** Leave without a report (back to Setup). */
  onLeave(): void;
}

/**
 * src/ui/report/index.tsx → export function ReportScreen. Shown once session.report.state is not
 * 'none': the report being written, a failure with Retry, the report.
 */
export interface ReportScreenProps {
  session: SessionStore;
  onAgain(): void;
  onHistory(): void;
}

/** src/ui/report/index.tsx → export function ReportView. Pure: also used by History for past sessions. */
export interface ReportViewProps {
  report: Report;
  lines: TranscriptLine[];
  onAgain?: () => void;
}

/** src/ui/history/index.tsx → export function HistoryScreen */
export interface HistoryScreenProps {
  onBack(): void;
}
